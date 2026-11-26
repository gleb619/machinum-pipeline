/**
 * Cursor bus behind the multiplexed live feed (`/api/live/*`, T441).
 *
 * Every published event gets a monotonic `id`; that id is the SSE `id:` and the long-poll
 * `since` cursor, so a client that switches between SSE and long-poll never loses or repeats
 * an event. Events are *absolute snapshots* (a publisher sends the whole current state, not a
 * delta), which makes a missed tick harmless: the next snapshot repairs it.
 *
 * The bus is transport-only. Who publishes what lives in `live-runs.ts`.
 */

export interface LiveEvent {
  /** Monotonic cursor; SSE `id:` and long-poll `since`. */
  id: number
  topic: string
  type: string
  data?: unknown
  ts: string
}

export type LiveSink = (event: LiveEvent) => void

export interface LiveBus {
  publish(topic: string, type: string, data?: unknown): LiveEvent
  /** Buffered events after `since` (oldest first). Empty when the cursor fell out of the ring. */
  after(since: number, topics?: ReadonlySet<string>): LiveEvent[]
  /** Resolve on the next matching event, or with `[]` after `timeoutMs`. */
  wait(
    since: number,
    topics: ReadonlySet<string> | undefined,
    timeoutMs: number,
  ): Promise<LiveEvent[]>
  subscribe(topics: ReadonlySet<string> | undefined, sink: LiveSink): () => void
  lastId(): number
  /** True when `since` cannot be replayed: the client is ahead (server restart) or behind the ring. */
  hasGap(since: number): boolean
  last(topic: string): LiveEvent | undefined
  reset(): void
}

/** Events kept for replay; a client further behind gets the current snapshot instead. */
export const LIVE_RING = 200

interface Waiter {
  topics: ReadonlySet<string> | undefined
  resolve: (events: LiveEvent[]) => void
  timer?: NodeJS.Timeout
}

function matches(topics: ReadonlySet<string> | undefined, topic: string): boolean {
  return topics === undefined || topics.size === 0 || topics.has(topic)
}

export function createLiveBus(ringSize = LIVE_RING): LiveBus {
  let nextId = 0
  const ring: LiveEvent[] = []
  const sinks = new Set<{ topics: ReadonlySet<string> | undefined; sink: LiveSink }>()
  const waiters = new Set<Waiter>()
  const latest = new Map<string, LiveEvent>()

  function oldestId(): number {
    return ring.length > 0 ? (ring[0] as LiveEvent).id : nextId + 1
  }

  function publish(topic: string, type: string, data?: unknown): LiveEvent {
    const event: LiveEvent = {
      id: ++nextId,
      topic,
      type,
      ...(data === undefined ? {} : { data }),
      ts: new Date().toISOString(),
    }
    ring.push(event)
    if (ring.length > ringSize) ring.splice(0, ring.length - ringSize)
    latest.set(topic, event)

    for (const entry of [...sinks]) {
      if (!matches(entry.topics, topic)) continue
      try {
        entry.sink(event)
      } catch {
        // A broken stream must never break the publisher.
      }
    }
    for (const waiter of [...waiters]) {
      if (!matches(waiter.topics, topic)) continue
      waiters.delete(waiter)
      if (waiter.timer) clearTimeout(waiter.timer)
      waiter.resolve([event])
    }
    return event
  }

  function after(since: number, topics?: ReadonlySet<string>): LiveEvent[] {
    return ring.filter((event) => event.id > since && matches(topics, event.topic))
  }

  function wait(
    since: number,
    topics: ReadonlySet<string> | undefined,
    timeoutMs: number,
  ): Promise<LiveEvent[]> {
    const buffered = after(since, topics)
    if (buffered.length > 0) return Promise.resolve(buffered)
    return new Promise<LiveEvent[]>((resolve) => {
      const waiter: Waiter = { topics, resolve }
      const finish = (events: LiveEvent[]): void => {
        if (!waiters.delete(waiter)) return
        if (waiter.timer) clearTimeout(waiter.timer)
        resolve(events)
      }
      waiter.timer = setTimeout(() => finish([]), timeoutMs)
      waiter.timer.unref?.()
      waiters.add(waiter)
    })
  }

  function subscribe(topics: ReadonlySet<string> | undefined, sink: LiveSink): () => void {
    const entry = { topics, sink }
    sinks.add(entry)
    return () => {
      sinks.delete(entry)
    }
  }

  function hasGap(since: number): boolean {
    if (since > nextId) return true
    return since < oldestId() - 1
  }

  function reset(): void {
    nextId = 0
    ring.length = 0
    latest.clear()
    for (const waiter of waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve([])
    }
    waiters.clear()
    sinks.clear()
  }

  return {
    publish,
    after,
    wait,
    subscribe,
    lastId: () => nextId,
    hasGap,
    last: (topic) => latest.get(topic),
    reset,
  }
}
