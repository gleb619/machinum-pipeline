export interface RemoteRunLogger {
  setRunId(runId: string): void
  info(message: string, meta?: Record<string, unknown>): void
  warn(message: string, meta?: Record<string, unknown>): void
  error(message: string, meta?: Record<string, unknown>): void
  debug(message: string, meta?: Record<string, unknown>): void
  flush(): Promise<void>
}

export interface RemoteRunFlags {
  url?: string
  tokenRef?: string
  allowVersionMismatch?: boolean
}

export interface RemoteRunOptions {
  projectRoot: string
  logger: RemoteRunLogger
  remote: RemoteRunFlags
  pipelineFile: string
  pipelineName?: string
  artifactIntervalMs?: number
  reconnectDelayMs?: number
}

export interface RemoteResumeOptions {
  projectRoot: string
  logger: RemoteRunLogger
  remote: RemoteRunFlags
  runId: string
  artifactIntervalMs?: number
  reconnectDelayMs?: number
}

export interface RemoteRunOutcome {
  runId: string
  state: 'done' | 'failed' | 'paused'
  exitCode: number
}

export interface RemoteWorkerRunOptions {
  projectRoot: string
  logger: RemoteRunLogger
  remote: RemoteRunFlags
  pipelineFile: string
  pipelineName?: string
  worker?: string
  tags?: string[]
  reconnectDelayMs?: number
}

export type RemoteTerminal = RemoteRunOutcome['state']

export interface RemoteEvent {
  type?: string
  ts?: string
  runId?: string
  stepId?: string
  error?: string
}

export interface RemoteRunState {
  id?: string
  state?: string
}

export const LOCAL_INPUT_SCHEMES = new Set(['jsonl', 'md', 'chapter', 'schema-doc'])
export const DEFAULT_ARTIFACT_INTERVAL_MS = 5_000
export const DEFAULT_RECONNECT_DELAY_MS = 750
