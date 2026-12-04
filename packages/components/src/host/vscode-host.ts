import type { PipelineGraphResponse } from '../graph/api'
import type {
  PipelineInfo,
  PipelineSource,
  RunInfo,
  StartRunOptions,
  StartRunResult,
} from '../lib/api'
import type { RunEventStream, RunEventStreamHandlers, StreamStatus } from '../lib/run-event-stream'
import type { HostAdapter } from './host'
import type {
  HostRequestPayload,
  HostResponse,
  HostStreamLine,
  HostStreamStatus,
  HostToWebview,
} from './messages'

/** The subset of the VS Code webview API this adapter needs. */
export interface WebviewApi {
  postMessage(message: unknown): void
  getState<T>(): T | undefined
  setState<T>(state: T): void
}

declare function acquireVsCodeApi(): WebviewApi

export type MessageTarget = Pick<Window, 'addEventListener' | 'removeEventListener'>

export interface VscodeHostOptions {
  /** Injected in tests; the webview entry uses `acquireVsCodeApi()`. */
  api?: WebviewApi
  /** Injected in tests; defaults to the webview `window`. */
  target?: MessageTarget
}

export interface VscodeHost extends HostAdapter {
  /** Drop the message listener and reject every in-flight request. */
  dispose(): void
}

interface PendingRequest {
  resolve(value: unknown): void
  reject(reason: Error): void
}

const STREAM_STATUS: Readonly<Record<HostStreamStatus, StreamStatus>> = {
  open: 'open',
  error: 'error',
  closed: 'closed',
}

/**
 * VS Code webview host (layout.md §11.3): request/response plus pushed run events over
 * `postMessage`, correlated by `requestId`. State round-trips through `vscode.getState()` so a
 * hidden webview can be recreated without `retainContextWhenHidden`.
 */
export function createVscodeHost(options: VscodeHostOptions = {}): VscodeHost {
  const api = options.api ?? acquireVsCodeApi()
  const target = options.target ?? (globalThis as unknown as MessageTarget)
  const pending = new Map<number, PendingRequest>()
  const subscriptions = new Map<
    string,
    { handlers: RunEventStreamHandlers; cursor: number; status: StreamStatus }
  >()
  let nextRequestId = 1
  let disposed = false

  function send(payload: HostRequestPayload): void {
    if (disposed) return
    api.postMessage({ ...payload, requestId: nextRequestId++ })
  }

  function request<T>(payload: HostRequestPayload): Promise<T> {
    if (disposed) return Promise.reject(new Error('host disposed'))
    const requestId = nextRequestId++
    return new Promise<T>((resolve, reject) => {
      pending.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject,
      })
      api.postMessage({ ...payload, requestId })
    })
  }

  function settle(data: HostResponse): void {
    const entry = pending.get(data.requestId)
    if (!entry) return
    pending.delete(data.requestId)
    if (data.ok) entry.resolve(data.value)
    else entry.reject(new Error(data.error))
  }

  function handleEvent(data: Exclude<HostToWebview, HostResponse>): void {
    if (data.kind !== 'runEvent' && data.kind !== 'runStatus') return
    const group = subscriptions.get(data.runId)
    if (!group) return
    if (data.kind === 'runEvent') {
      const line: HostStreamLine = data.line
      if (line.id !== null && line.id > group.cursor) group.cursor = line.id
      group.handlers.onLine(line)
      return
    }
    group.status = STREAM_STATUS[data.status]
    group.handlers.onStatus(group.status, data.detail)
  }

  function onMessage(event: MessageEvent<HostToWebview>): void {
    const data = event.data
    if (typeof data !== 'object' || data === null) return
    if ('requestId' in data && typeof data.requestId === 'number') settle(data as HostResponse)
    else if ('kind' in data && (data.kind === 'runEvent' || data.kind === 'runStatus')) {
      handleEvent(data)
    }
  }

  target.addEventListener('message', onMessage as EventListener)

  return {
    listPipelines: () => request<PipelineInfo[]>({ kind: 'listPipelines' }),
    listRuns: () => request<RunInfo[] | null>({ kind: 'listRuns' }),
    getSource: (declared: string) => request<PipelineSource>({ kind: 'getSource', declared }),
    getGraph: (declared: string) => request<PipelineGraphResponse>({ kind: 'getGraph', declared }),
    startRun: (declared: string, startOptions?: StartRunOptions) =>
      request<StartRunResult>({ kind: 'startRun', declared, options: startOptions }),
    pauseRun: (runId: string) => request<void>({ kind: 'pauseRun', runId }),
    resumeRun: (runId: string) => request<void>({ kind: 'resumeRun', runId }),
    stopRun: (runId: string) => request<void>({ kind: 'stopRun', runId }),
    subscribeEvents(runId: string, handlers: RunEventStreamHandlers): RunEventStream {
      const group = { handlers, cursor: 0, status: 'open' as StreamStatus }
      subscriptions.set(runId, group)
      void request<void>({ kind: 'subscribeEvents', runId }).catch((failure: unknown) => {
        group.status = 'error'
        handlers.onStatus('error', errorText(failure))
      })
      return {
        close() {
          if (group.status !== 'closed') {
            group.status = 'closed'
            handlers.onStatus('closed')
          }
          subscriptions.delete(runId)
          send({ kind: 'unsubscribeEvents', runId })
        },
        cursor: () => group.cursor,
        status: () => group.status,
        retry: () => send({ kind: 'retryEvents', runId }),
      }
    },
    revealLine(file: string, line: number): void {
      send({ kind: 'revealLine', file, line })
    },
    notify(message: string): void {
      send({ kind: 'notify', message })
    },
    getState<T>(key: string): T | undefined {
      const state = api.getState<Record<string, unknown>>()
      return state?.[key] as T | undefined
    },
    setState<T>(key: string, value: T): void {
      const state = api.getState<Record<string, unknown>>() ?? {}
      api.setState({ ...state, [key]: value })
    },
    dispose(): void {
      disposed = true
      target.removeEventListener('message', onMessage as EventListener)
      for (const entry of pending.values()) entry.reject(new Error('host disposed'))
      pending.clear()
      subscriptions.clear()
    },
  }
}

function errorText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}
