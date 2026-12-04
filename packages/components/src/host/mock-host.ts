import type { PipelineGraphResponse } from '../graph/api'
import type {
  PipelineInfo,
  PipelineSource,
  RunInfo,
  StartRunOptions,
  StartRunResult,
} from '../lib/api'
import type {
  RunEventStream,
  RunEventStreamHandlers,
  StreamLine,
  StreamStatus,
} from '../lib/run-event-stream'
import type { HostAdapter } from './host'

/** One recorded adapter call; tests assert on the operation, not on a spy implementation. */
export type MockHostCall =
  | { kind: 'listPipelines' }
  | { kind: 'listRuns' }
  | { kind: 'getSource'; declared: string }
  | { kind: 'getGraph'; declared: string }
  | { kind: 'startRun'; declared: string; options?: StartRunOptions }
  | { kind: 'pauseRun'; runId: string }
  | { kind: 'resumeRun'; runId: string }
  | { kind: 'stopRun'; runId: string }
  | { kind: 'subscribeEvents'; runId: string }
  | { kind: 'revealLine'; file: string; line: number }
  | { kind: 'notify'; message: string }
  | { kind: 'getState'; key: string }
  | { kind: 'setState'; key: string; value: unknown }

export interface MockHostOptions {
  pipelines?: PipelineInfo[]
  runs?: RunInfo[] | null
  sources?: Record<string, PipelineSource>
  graphs?: Record<string, PipelineGraphResponse>
  startRun?: (declared: string, options?: StartRunOptions) => Promise<StartRunResult>
}

export interface MockHost extends HostAdapter {
  readonly calls: MockHostCall[]
  readonly notified: string[]
  readonly revealed: Array<{ file: string; line: number }>
  readonly state: Map<string, unknown>
  emitRunEvent(runId: string, line: StreamLine): void
  emitRunStatus(runId: string, status: StreamStatus, detail?: string): void
}

interface Subscription {
  handlers: RunEventStreamHandlers
  cursor: number
  status: StreamStatus
}

/**
 * In-memory host for tests, Vite dev and label snapshots. It answers from the configured data,
 * records every call, and lets a test push run stream frames by hand.
 */
export function createMockHost(options: MockHostOptions = {}): MockHost {
  const calls: MockHostCall[] = []
  const notified: string[] = []
  const revealed: Array<{ file: string; line: number }> = []
  const state = new Map<string, unknown>()
  const subscriptions = new Map<string, Set<Subscription>>()
  let runCounter = 0

  function subscribe(runId: string, handlers: RunEventStreamHandlers): RunEventStream {
    const subscription: Subscription = { handlers, cursor: 0, status: 'open' }
    let group = subscriptions.get(runId)
    if (!group) {
      group = new Set()
      subscriptions.set(runId, group)
    }
    group.add(subscription)
    return {
      close() {
        subscription.status = 'closed'
        group?.delete(subscription)
      },
      cursor: () => subscription.cursor,
      status: () => subscription.status,
      retry() {
        if (subscription.status === 'closed') return
        subscription.status = 'open'
        subscription.handlers.onStatus('open')
      },
    }
  }

  return {
    calls,
    notified,
    revealed,
    state,
    async listPipelines(): Promise<PipelineInfo[]> {
      calls.push({ kind: 'listPipelines' })
      return options.pipelines ?? []
    },
    async listRuns(): Promise<RunInfo[] | null> {
      calls.push({ kind: 'listRuns' })
      return options.runs ?? []
    },
    async getSource(declared: string): Promise<PipelineSource> {
      calls.push({ kind: 'getSource', declared })
      return options.sources?.[declared] ?? { declared, path: declared, text: '' }
    },
    async getGraph(declared: string): Promise<PipelineGraphResponse> {
      calls.push({ kind: 'getGraph', declared })
      return options.graphs?.[declared] ?? { declared, pipelines: [] }
    },
    async startRun(declared: string, startOptions?: StartRunOptions): Promise<StartRunResult> {
      calls.push({ kind: 'startRun', declared, options: startOptions })
      if (options.startRun) return options.startRun(declared, startOptions)
      runCounter += 1
      return { runId: `mock-run-${runCounter}` }
    },
    async pauseRun(runId: string): Promise<void> {
      calls.push({ kind: 'pauseRun', runId })
    },
    async resumeRun(runId: string): Promise<void> {
      calls.push({ kind: 'resumeRun', runId })
    },
    async stopRun(runId: string): Promise<void> {
      calls.push({ kind: 'stopRun', runId })
    },
    subscribeEvents(runId: string, handlers: RunEventStreamHandlers): RunEventStream {
      calls.push({ kind: 'subscribeEvents', runId })
      return subscribe(runId, handlers)
    },
    revealLine(file: string, line: number): void {
      calls.push({ kind: 'revealLine', file, line })
      revealed.push({ file, line })
    },
    notify(message: string): void {
      calls.push({ kind: 'notify', message })
      notified.push(message)
    },
    getState<T>(key: string): T | undefined {
      calls.push({ kind: 'getState', key })
      return state.get(key) as T | undefined
    },
    setState<T>(key: string, value: T): void {
      calls.push({ kind: 'setState', key, value })
      state.set(key, value)
    },
    emitRunEvent(runId: string, line: StreamLine): void {
      for (const subscription of subscriptions.get(runId) ?? []) {
        if (line.id !== null && line.id > subscription.cursor) subscription.cursor = line.id
        subscription.handlers.onLine(line)
      }
    },
    emitRunStatus(runId: string, status: StreamStatus, detail?: string): void {
      for (const subscription of subscriptions.get(runId) ?? []) {
        subscription.status = status
        subscription.handlers.onStatus(status, detail)
      }
    },
  }
}
