import type { Dirent, Stats } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { type LiveBus, type LiveEvent, type LiveSink, createLiveBus } from './live-events.js'

/**
 * Server-side run watching for the live feed (T441).
 *
 * One ticker per served project root snapshots `.mt/runs` and publishes a `runs` event only when
 * the snapshot changed (ids, states, or a run's `rev` — the stat fingerprint of the files the run
 * views read). Every browser/transport connection on that root shares the ticker, so N clients
 * cost one readdir per tick instead of N polling loops.
 *
 * The ticker exists only while someone is subscribed: the first subscriber starts it, the last
 * one stops it. Nitro dev and `mt serve` need no lifecycle hook.
 */

export const LIVE_TOPIC_RUNS = 'runs'

/** One row of the runs snapshot; `rev` changes when any file the run views read changed. */
export interface LiveRun {
  id: string
  state: string
  started?: string
  rev: string
}

export interface LiveRunsPayload {
  runs: LiveRun[]
}

type Topics = ReadonlySet<string> | undefined

export interface LiveSubscription {
  /** Snapshot published before this subscription attached, if any. */
  snapshot: LiveEvent | null
  after(since: number): LiveEvent[]
  wait(since: number, timeoutMs: number): Promise<LiveEvent[]>
  lastId(): number
  hasGap(since: number): boolean
  stop(): void
}

interface RunHub {
  bus: LiveBus
  snapshot: LiveEvent | null
  signature: string
  refs: number
  timer: NodeJS.Timeout | undefined
  ticking: boolean
  dirty: boolean
}

const hubs = new Map<string, RunHub>()

function envMs(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

/** Snapshot cadence of the shared ticker. */
export function liveWatchMs(): number {
  return envMs('MT_LIVE_WATCH_MS', 1_000)
}

/** SSE comment cadence; keeps proxies from idling the stream out (Cloudflare closes at ~100 s). */
export function liveHeartbeatMs(): number {
  return envMs('MT_LIVE_SSE_HEARTBEAT_MS', 15_000)
}

/** Longest a `GET /api/live/poll` may hold the request open. */
export function livePollWaitMs(): number {
  return envMs('MT_LIVE_POLL_WAIT_MS', 25_000)
}

function hubFor(root: string): RunHub {
  let hub = hubs.get(root)
  if (hub === undefined) {
    hub = {
      bus: createLiveBus(),
      snapshot: null,
      signature: '',
      refs: 0,
      timer: undefined,
      ticking: false,
      dirty: false,
    }
    hubs.set(root, hub)
  }
  return hub
}

function stamp(info: Stats | null): string {
  return info === null ? '-' : `${info.mtimeMs}:${info.size}`
}

async function statOf(path: string): Promise<Stats | null> {
  try {
    return await stat(path)
  } catch {
    return null
  }
}

/**
 * One snapshot of `.mt/runs`. `rev` covers the files the run views refetch on: `state.json`
 * (state, checkpoint, log count), appended events and step logs.
 */
async function readRuns(root: string): Promise<LiveRun[]> {
  const runsDir = join(root, '.mt', 'runs')
  let entries: Dirent[]
  try {
    entries = await readdir(runsDir, { withFileTypes: true })
  } catch {
    return []
  }

  const runs: LiveRun[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(runsDir, entry.name)
    const [stateFile, eventsFile, logsDir] = await Promise.all([
      statOf(join(dir, 'state.json')),
      statOf(join(dir, 'events.jsonl')),
      statOf(join(dir, 'logs')),
    ])
    let state = 'unknown'
    let started: string | undefined
    try {
      const parsed: unknown = JSON.parse(await readFile(join(dir, 'state.json'), 'utf-8'))
      if (typeof parsed === 'object' && parsed !== null) {
        const record = parsed as Record<string, unknown>
        if (typeof record.state === 'string') state = record.state
        if (typeof record.startedAt === 'string') started = record.startedAt
      }
    } catch {
      // A missing or half-written state.json is still a run row (state stays `unknown`).
    }
    runs.push({
      id: entry.name,
      state,
      ...(started === undefined ? {} : { started }),
      rev: [stamp(stateFile), stamp(eventsFile), stamp(logsDir)].join('|'),
    })
  }
  return runs
}

async function tick(hub: RunHub, root: string): Promise<void> {
  if (hub.ticking) {
    hub.dirty = true
    return
  }
  hub.ticking = true
  try {
    const runs = await readRuns(root)
    const signature = JSON.stringify(runs)
    if (signature !== hub.signature) {
      hub.signature = signature
      const payload: LiveRunsPayload = { runs }
      hub.snapshot = hub.bus.publish(LIVE_TOPIC_RUNS, 'snapshot', payload)
    }
  } catch {
    // A transient filesystem error keeps the previous snapshot; the next tick retries.
  } finally {
    hub.ticking = false
    if (hub.dirty) {
      hub.dirty = false
      void tick(hub, root)
    }
  }
}

function startTicker(hub: RunHub, root: string): void {
  if (hub.timer === undefined) {
    const timer = setInterval(() => void tick(hub, root), liveWatchMs())
    timer.unref?.()
    hub.timer = timer
  }
  void tick(hub, root)
}

function stopTicker(hub: RunHub): void {
  if (hub.timer === undefined) return
  clearInterval(hub.timer)
  hub.timer = undefined
}

/**
 * Attach `sink` to the run snapshot stream of `root`. Starting the shared ticker and the first
 * snapshot read are immediate; `snapshot` is what was already published, so a fresh stream has
 * data before the first tick lands.
 */
export function subscribeLiveRuns(root: string, topics: Topics, sink: LiveSink): LiveSubscription {
  const hub = hubFor(root)
  hub.refs += 1
  const unsubscribe = hub.bus.subscribe(topics, sink)
  startTicker(hub, root)

  let stopped = false
  return {
    get snapshot() {
      return hub.snapshot
    },
    after: (since) => hub.bus.after(since, topics),
    wait: (since, timeoutMs) => hub.bus.wait(since, topics, timeoutMs),
    lastId: () => hub.bus.lastId(),
    hasGap: (since) => hub.bus.hasGap(since),
    stop: () => {
      if (stopped) return
      stopped = true
      unsubscribe()
      hub.refs -= 1
      if (hub.refs <= 0) {
        hub.refs = 0
        stopTicker(hub)
      }
    },
  }
}

/** Test helper: drop every hub, ticker and cursor. */
export function resetLiveRuns(): void {
  for (const hub of hubs.values()) {
    stopTicker(hub)
    hub.bus.reset()
  }
  hubs.clear()
}

/** Parse `?topics=a,b`; empty/absent means every topic. */
export function requestedTopics(value: unknown): Topics {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  const names = raw
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
  return names.length > 0 ? new Set(names) : undefined
}

/** `Last-Event-ID` (SSE) wins over `?since=`; anything else is the start of the ring. */
export function requestedSince(header: string | undefined, query: unknown): number {
  const fromQuery = Number(query)
  if (Number.isSafeInteger(fromQuery) && fromQuery >= 0) return fromQuery
  const fromHeader = Number(header)
  return Number.isSafeInteger(fromHeader) && fromHeader >= 0 ? fromHeader : 0
}
