import { type InjectionKey, hasInjectionContext, inject, provide } from 'vue'
import type { PipelineGraphResponse } from '../graph/api'
import type {
  PipelineInfo,
  PipelineSource,
  RunInfo,
  StartRunOptions,
  StartRunResult,
} from '../lib/api'
import type { RunEventStream, RunEventStreamHandlers } from '../lib/run-event-stream'
import { httpHost } from './http-host'

/**
 * Host boundary for the shared components (layout.md §11.1).
 *
 * Components never call `fetch`, `window.location` or `acquireVsCodeApi()` directly. They ask for
 * the adapter through {@link useHost}; the web shell, the VS Code webview and tests each provide
 * their own implementation.
 */
export interface HostAdapter {
  listPipelines(): Promise<PipelineInfo[]>
  listRuns(): Promise<RunInfo[] | null>
  getSource(declared: string): Promise<PipelineSource>
  getGraph(declared: string): Promise<PipelineGraphResponse>
  startRun(declared: string, options?: StartRunOptions): Promise<StartRunResult>
  pauseRun(runId: string): Promise<void>
  resumeRun(runId: string): Promise<void>
  stopRun(runId: string): Promise<void>
  subscribeEvents(runId: string, handlers: RunEventStreamHandlers): RunEventStream
  /** Put the host's editor cursor on `file:line`; the web shell has no native editor. */
  revealLine(file: string, line: number): void
  notify(message: string): void
  /** View state the host persists (webview `getState`); `undefined` when the host has none. */
  getState<T>(key: string): T | undefined
  setState<T>(key: string, value: T): void
}

export const HOST_KEY: InjectionKey<HostAdapter> = Symbol('mt-host')

/** Provide the host to descendants; returns the same adapter for chaining. */
export function provideHost(host: HostAdapter): HostAdapter {
  provide(HOST_KEY, host)
  return host
}

/**
 * The provided host, else the HTTP adapter. The fallback keeps the web shell and existing
 * component tests working without a provider, matching {@link useUiSettingsStore}.
 */
export function useHost(): HostAdapter {
  if (hasInjectionContext()) {
    const provided = inject(HOST_KEY, null)
    if (provided) return provided
  }
  return httpHost
}
