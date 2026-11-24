import type { RemoteRunLogger } from '../../utils/remote-run.js'

export const DEFAULT_ALLOW_PIPELINES = ['pipelines/**']
export const DEFAULT_MAX_RUNS = 1
export const DEFAULT_RECONNECT_MS = 500
export const MAX_RECONNECT_MS = 10_000
export const DEFAULT_HEARTBEAT_MS = 20_000
export const DEFAULT_PROJECT_POLL_MS = 60_000

export interface WorkerCommandOptions {
  mainUrl?: string
  tokenRef?: string
  name?: string
  tags: string[]
  maxRuns: number
  allowPipelines: string[]
}

export interface WorkerSignal {
  id: number
  type: string
  ts: string
  data?: Record<string, unknown>
}

export interface WorkerChildSpec {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

export interface WorkerSpawnContext {
  runId: string
  pipeline?: string
  mode: 'run' | 'resume'
  spec: WorkerChildSpec
}

export interface ChildHandle {
  pid?: number
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): void
  on(event: 'error', listener: (error: Error) => void): void
  kill(signal?: NodeJS.Signals): boolean
}

export interface WorkerRunOptions {
  mainUrl: string
  token?: string
  name?: string
  tags?: string[]
  maxRuns?: number
  allowPipelines?: string[]
  projectRoot?: string
  logger?: RemoteRunLogger
  reconnectDelayMs?: number
  heartbeatIntervalMs?: number
  projectPollIntervalMs?: number
  spawnChild?: (context: WorkerSpawnContext) => ChildHandle
  signal?: AbortSignal
}

export interface ActiveRun {
  runId: string
  pipeline?: string
  child: ChildHandle
  cancelled: boolean
}
