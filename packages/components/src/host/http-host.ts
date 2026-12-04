import { fetchPipelineGraph } from '../graph/api'
import {
  type StartRunOptions,
  type StartRunResult,
  listPipelines,
  listRuns,
  pauseRun,
  resumeRun,
  startRun,
  stopRun,
} from '../lib/api'
import {
  type RunEventStream,
  type RunEventStreamHandlers,
  subscribeRunEvents,
} from '../lib/run-event-stream'
import { fetchSource } from '../panes/source'
import type { HostAdapter } from './host'

/**
 * Web host (layout.md §11.2): every operation maps to the `mt serve` HTTP API and its SSE stream.
 * No component imports this module directly; the shell provides the singleton.
 */
export function createHttpHost(): HostAdapter {
  return {
    listPipelines,
    listRuns,
    getSource: fetchSource,
    getGraph: fetchPipelineGraph,
    startRun: (declared: string, options?: StartRunOptions): Promise<StartRunResult> =>
      startRun(declared, options),
    pauseRun,
    resumeRun,
    stopRun,
    subscribeEvents: (runId: string, handlers: RunEventStreamHandlers): RunEventStream =>
      subscribeRunEvents(runId, handlers),
    revealLine(file: string, line: number): void {
      dispatchHostEvent('mt-host-reveal-line', { file, line })
    },
    notify(message: string): void {
      dispatchHostEvent('mt-host-notify', message)
    },
    getState<T>(_key: string): T | undefined {
      return undefined
    },
    setState<T>(_key: string, _value: T): void {
      // The web host keeps view state in the URL and the workspace store.
    },
  }
}

function dispatchHostEvent(name: string, detail: unknown): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return
  window.dispatchEvent(new CustomEvent(name, { detail }))
}

export const httpHost: HostAdapter = createHttpHost()
