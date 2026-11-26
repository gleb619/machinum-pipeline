import { type SseFrame, createSseParser } from './sse-parser'

/**
 * Client half of the live transport ladder (T441): `sse -> poll -> offline`.
 *
 * Tier rules:
 * - `sse`: one streamed `GET api/live/events` connection, heartbeat comments included.
 * - `poll`: `GET api/live/poll?since=&wait=` long-poll loop, plus a periodic SSE upgrade probe
 *   that runs *next to* the poll loop, so a probe never opens a data gap.
 * - `offline`: neither works (server down); the consumers fall back to their own timers and this
 *   module retries the poll tier every `offlineRetryMs`.
 *
 * Downgrade happens after `failureThreshold` consecutive failures (backoff between retries), the
 * chosen tier is remembered in `sessionStorage` so a reload does not immediately re-try a tier the
 * environment already refused, and the event cursor (`since`) is shared by both transports, so a
 * switch replays from exactly the last applied event.
 *
 * Every event is an absolute snapshot: applying the same snapshot twice is a no-op, so a cursor
 * that fell out of the server ring is repaired by the next snapshot instead of a resync protocol.
 */

export type LiveTier = 'sse' | 'poll' | 'offline'

export interface LiveEvent {
  id: number
  topic: string
  type: string
  data?: unknown
  ts: string
}

export interface LiveState {
  tier: LiveTier
  /** Cursor shared by SSE (`Last-Event-ID`) and long-poll (`since`). */
  since: number
  failures: number
  lastError: string | null
  /** When the next SSE upgrade probe fires, while `tier === 'poll'`. */
  nextUpgradeAt: number | null
  /** When the last event was applied (client clock); `null` before the first one (T442 modal). */
  lastEventAt: number | null
}

export interface LiveTimings {
  pollWaitSec: number
  pollTimeoutMs: number
  sseFirstByteMs: number
  probeFirstByteMs: number
  sseIdleMs: number
  retryMs: number
  upgradeMs: number
  offlineRetryMs: number
  failureThreshold: number
}

export interface LiveStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type LiveFetch = (input: string, init: RequestInit) => Promise<Response>

export interface LiveTransportOptions {
  /** Relative endpoint directory, resolved against `document.baseURI` (works under `/mt/`). */
  base?: string
  topics?: readonly string[]
  fetchImpl?: LiveFetch
  storage?: LiveStorage | null
  storageKey?: string
  now?: () => number
  timings?: Partial<LiveTimings>
}

export type LiveSink = (event: LiveEvent) => void

export interface LiveTransport {
  start(): void
  stop(): void
  subscribe(topic: string, sink: LiveSink): () => void
  /**
   * Subscribe to status changes; fires when the tier, the failure count, the last error, the next
   * upgrade or the last event time changed — not on every duplicate snapshot.
   */
  onState(sink: (state: LiveState) => void): () => void
  state(): LiveState
  /**
   * Manual tier override from the status modal (T442): jump to `tier` now, resetting the ladder.
   * The automatic downgrade rules still apply afterwards, so a forced tier that keeps failing
   * falls back on its own.
   */
  force(tier: Exclude<LiveTier, 'offline'>): void
  /** Retry the current tier immediately (from `offline`, the poll tier, as the timer would). */
  retry(): void
}

export const LIVE_DEFAULTS: LiveTimings = {
  pollWaitSec: 25,
  pollTimeoutMs: 40_000,
  sseFirstByteMs: 8_000,
  probeFirstByteMs: 3_000,
  sseIdleMs: 45_000,
  retryMs: 1_000,
  upgradeMs: 60_000,
  offlineRetryMs: 30_000,
  failureThreshold: 2,
}

// Root-relative on purpose: the studio is served under `/mt/p/<project>/`, so a relative
// base would resolve against the page path (`/mt/p/<project>/api/live/...`) and 404.
// Every other API call in the app is `/api/...`; keep the live transport consistent.
const DEFAULT_BASE = '/api/live/'
const DEFAULT_STORAGE_KEY = 'mt-live-tier'

function defaultStorage(): LiveStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

function baseUri(): string {
  if (typeof document !== 'undefined' && typeof document.baseURI === 'string')
    return document.baseURI
  return 'http://localhost/'
}

function globalFetch(): LiveFetch {
  const impl = (globalThis as { fetch?: LiveFetch }).fetch
  if (impl === undefined) return () => Promise.reject(new Error('fetch unavailable'))
  return (input, init) => impl(input, init)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Keep a timer from holding the Node event loop open; no-op for a browser timer handle. */
function unref(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === 'object' && timer !== null) timer.unref?.()
}

function normalizeEvent(raw: unknown): LiveEvent | null {
  if (typeof raw !== 'object' || raw === null) return null
  const record = raw as Record<string, unknown>
  const id = Number(record.id)
  if (!Number.isSafeInteger(id) || id < 0) return null
  if (typeof record.topic !== 'string') return null
  return {
    id,
    topic: record.topic,
    type: typeof record.type === 'string' ? record.type : 'message',
    ...(record.data === undefined ? {} : { data: record.data }),
    ts: typeof record.ts === 'string' ? record.ts : new Date().toISOString(),
  }
}

function toEvent(frame: SseFrame): LiveEvent | null {
  try {
    return normalizeEvent(JSON.parse(frame.data))
  } catch {
    return null
  }
}

export function createLiveTransport(options: LiveTransportOptions = {}): LiveTransport {
  const timings: LiveTimings = { ...LIVE_DEFAULTS, ...options.timings }
  const topics = options.topics && options.topics.length > 0 ? new Set(options.topics) : undefined
  const topicParam = topics === undefined ? '' : [...topics].join(',')
  const requestedBase = options.base ?? DEFAULT_BASE
  const base = requestedBase.endsWith('/') ? requestedBase : `${requestedBase}/`
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const now = options.now ?? (() => Date.now())
  // Resolved per call, so the shell's `x-mt-project` fetch wrapper (installed at boot) applies.
  const fetchImpl: LiveFetch = options.fetchImpl ?? ((input, init) => globalFetch()(input, init))

  const sinks = new Map<string, Set<LiveSink>>()
  const stateSinks = new Set<(state: LiveState) => void>()
  const state: LiveState = {
    tier: resumedTier(),
    since: 0,
    failures: 0,
    lastError: null,
    nextUpgradeAt: null,
    lastEventAt: null,
  }

  let running = false
  let epoch = 0
  let sseAbort: AbortController | null = null
  let pollAbort: AbortController | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let upgradeTimer: ReturnType<typeof setTimeout> | undefined
  let firstByteTimer: ReturnType<typeof setTimeout> | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  function resumedTier(): LiveTier {
    try {
      return storage?.getItem(storageKey) === 'poll' ? 'poll' : 'sse'
    } catch {
      return 'sse'
    }
  }

  function persist(tier: LiveTier): void {
    try {
      if (tier === 'sse') storage?.setItem(storageKey, 'sse')
      else storage?.setItem(storageKey, 'poll')
    } catch {
      // Private mode/quota: stickiness is an optimisation, not a requirement.
    }
  }

  function emit(): void {
    const snapshot = { ...state }
    for (const sink of [...stateSinks]) {
      try {
        sink(snapshot)
      } catch {
        // One broken status listener must not break the transport.
      }
    }
  }

  function setState(patch: Partial<LiveState>): void {
    const next: LiveState = { ...state, ...patch }
    const changed =
      next.tier !== state.tier ||
      next.failures !== state.failures ||
      next.lastError !== state.lastError ||
      next.nextUpgradeAt !== state.nextUpgradeAt ||
      next.lastEventAt !== state.lastEventAt
    Object.assign(state, next)
    if (changed) emit()
  }

  function clearTimer(timer: ReturnType<typeof setTimeout> | undefined): void {
    if (timer !== undefined) clearTimeout(timer)
  }

  function teardown(): void {
    sseAbort?.abort()
    sseAbort = null
    pollAbort?.abort()
    pollAbort = null
    clearTimer(retryTimer)
    clearTimer(upgradeTimer)
    clearTimer(firstByteTimer)
    clearTimer(idleTimer)
    retryTimer = undefined
    upgradeTimer = undefined
    firstByteTimer = undefined
    idleTimer = undefined
  }

  function endpoint(path: string, params: Record<string, string>): string {
    const target = new URL(`${base}${path}`, baseUri())
    if (topicParam !== '') target.searchParams.set('topics', topicParam)
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value)
    return target.toString()
  }

  function dispatch(event: LiveEvent, initial: boolean): void {
    // The first frame of a connection is the server's current snapshot. A lower id than our
    // cursor means the server restarted (ids start over), so trust the frame and resync.
    if (initial && event.id <= state.since) state.since = 0
    if (event.id <= state.since) return
    state.since = event.id
    for (const topic of [event.topic, '*']) {
      for (const sink of [...(sinks.get(topic) ?? [])]) {
        try {
          sink(event)
        } catch {
          // A view that throws must not kill the stream.
        }
      }
    }
    setState({ lastEventAt: now() })
  }

  function activate(tier: LiveTier): void {
    if (tier === 'sse') void runSse(false)
    else if (tier === 'poll') {
      scheduleUpgrade()
      void runPoll(epoch)
    } else {
      retryTimer = setTimeout(() => enter('poll'), timings.offlineRetryMs)
      unref(retryTimer)
    }
  }

  function enter(tier: LiveTier, clearError = false): void {
    epoch += 1
    teardown()
    setState({
      tier,
      failures: 0,
      nextUpgradeAt: null,
      ...(clearError ? { lastError: null } : {}),
    })
    persist(tier)
    if (running) activate(tier)
  }

  /** Re-run the same tier after a failure; the consecutive failure count must survive. */
  function rerun(tier: 'sse' | 'poll'): void {
    epoch += 1
    teardown()
    if (running) activate(tier)
  }

  function fail(tier: 'sse' | 'poll', error: string): void {
    if (!running) return
    state.failures += 1
    state.lastError = error
    emit()
    if (state.failures >= timings.failureThreshold) {
      enter(tier === 'sse' ? 'poll' : 'offline')
      return
    }
    retryTimer = setTimeout(() => rerun(tier), timings.retryMs * state.failures)
    unref(retryTimer)
  }

  function scheduleUpgrade(): void {
    clearTimer(upgradeTimer)
    const delay = timings.upgradeMs
    setState({ nextUpgradeAt: now() + delay })
    upgradeTimer = setTimeout(() => {
      upgradeTimer = undefined
      setState({ nextUpgradeAt: null })
      void runSse(true)
    }, delay)
    unref(upgradeTimer)
  }

  function promote(): void {
    clearTimer(upgradeTimer)
    upgradeTimer = undefined
    // Bump the epoch first: the poll loop must see itself as superseded, not failed.
    epoch += 1
    pollAbort?.abort()
    pollAbort = null
    setState({ tier: 'sse', failures: 0, lastError: null, nextUpgradeAt: null })
    persist('sse')
  }

  function sseFailure(probe: boolean, controller: AbortController, error: string): void {
    if (sseAbort !== controller) return
    sseAbort = null
    clearTimer(firstByteTimer)
    clearTimer(idleTimer)
    firstByteTimer = undefined
    idleTimer = undefined
    if (probe) {
      setState({ lastError: error })
      if (running && state.tier === 'poll') scheduleUpgrade()
      return
    }
    fail('sse', error)
  }

  async function runSse(probe: boolean): Promise<void> {
    const controller = new AbortController()
    sseAbort = controller
    let accepted = false
    let deliberate = false

    const timeoutMs = probe ? timings.probeFirstByteMs : timings.sseFirstByteMs
    firstByteTimer = setTimeout(() => {
      if (accepted) return
      deliberate = true
      controller.abort()
      sseFailure(probe, controller, 'sse: no data (blocked or buffered)')
    }, timeoutMs)
    unref(firstByteTimer)

    const armIdle = (): void => {
      clearTimer(idleTimer)
      idleTimer = setTimeout(() => {
        deliberate = true
        controller.abort()
        sseFailure(probe, controller, 'sse: idle stream')
      }, timings.sseIdleMs)
      unref(idleTimer)
    }

    try {
      const headers: Record<string, string> = { Accept: 'text/event-stream' }
      if (state.since > 0) headers['Last-Event-ID'] = String(state.since)
      const res = await fetchImpl(endpoint('events', {}), {
        headers,
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!res.ok || res.body === null) throw new Error(`HTTP ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const parser = createSseParser()
      let initial = true
      let promoted = false

      while (running) {
        const { done, value } = await reader.read()
        if (done) break
        accepted = true
        clearTimer(firstByteTimer)
        firstByteTimer = undefined
        armIdle()
        for (const frame of parser.push(decoder.decode(value, { stream: true }))) {
          const event = toEvent(frame)
          if (event === null) continue
          if (probe && !promoted) {
            promoted = true
            promote()
          }
          dispatch(event, initial)
          initial = false
        }
      }
      if (running && !deliberate) sseFailure(probe, controller, 'sse: stream ended')
    } catch (error) {
      if (!running || deliberate || sseAbort !== controller) return
      sseFailure(probe, controller, `sse: ${messageOf(error)}`)
    }
  }

  async function runPoll(startedEpoch: number): Promise<void> {
    while (running && startedEpoch === epoch) {
      const controller = new AbortController()
      pollAbort = controller
      let timedOut = false
      const timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timings.pollTimeoutMs)
      unref(timeout)

      try {
        const res = await fetchImpl(
          endpoint('poll', { since: String(state.since), wait: String(timings.pollWaitSec) }),
          { headers: { Accept: 'application/json' }, cache: 'no-store', signal: controller.signal },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = (await res.json()) as { events?: unknown; since?: unknown }
        clearTimeout(timeout)
        pollAbort = null
        if (!running || startedEpoch !== epoch) return

        // A lower server cursor means the server restarted; ids start over, so resync.
        if (typeof body.since === 'number' && body.since < state.since) state.since = 0
        const events = Array.isArray(body.events) ? body.events : []
        for (const raw of events) {
          const event = normalizeEvent(raw)
          if (event !== null) dispatch(event, false)
        }
        if (state.failures !== 0 || state.lastError !== null) {
          setState({ failures: 0, lastError: null })
        }
      } catch (error) {
        clearTimeout(timeout)
        pollAbort = null
        if (!running || startedEpoch !== epoch) return
        fail('poll', `poll: ${timedOut ? 'timeout' : messageOf(error)}`)
        return
      }
    }
  }

  function start(): void {
    if (running) return
    running = true
    enter(state.tier)
  }

  function stop(): void {
    running = false
    epoch += 1
    teardown()
  }

  /** Manual override from the status modal: restart the ladder at `tier`, forgetting the last error. */
  function force(tier: Exclude<LiveTier, 'offline'>): void {
    enter(tier, true)
  }

  /** Retry now instead of waiting for the backoff/offline timer. */
  function retry(): void {
    enter(state.tier === 'offline' ? 'poll' : state.tier, true)
  }

  return {
    start,
    stop,
    force,
    retry,
    subscribe(topic, sink) {
      let set = sinks.get(topic)
      if (set === undefined) {
        set = new Set()
        sinks.set(topic, set)
      }
      set.add(sink)
      return () => {
        set?.delete(sink)
      }
    },
    onState(sink) {
      stateSinks.add(sink)
      return () => {
        stateSinks.delete(sink)
      }
    },
    state: () => ({ ...state }),
  }
}
