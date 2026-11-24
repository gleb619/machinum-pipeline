import type { CheckpointNode } from '@mt/core'

export const DEFAULT_RUN_LIMIT = 10
export const MAX_SLOWEST_STEPS = 5
export const KNOWN_ENTRIES = [
  'runs',
  'cache',
  'vault.json',
  'master.key',
  'backend',
  'router',
] as const

export interface InfoOptions {
  json: boolean
  runs: number
}

export interface SizeEntry {
  name: string
  type: 'dir' | 'file'
  bytes: number
  mb: number
  files: number
}

export interface CheckpointCounts {
  total: number
  done: number
  failed: number
  inProgress: number
  pending: number
}

export interface StepCounts {
  /** Unique steps that emitted a `step-done` event (top-level steps have no checkpoint node). */
  done: number
  /** Total `step-done` events, including repeats after a resume. */
  events: number
  /** Nested-scope nodes from the checkpoint tree (fork/subflow/batch). */
  checkpoint: CheckpointCounts
}

export interface SlowStep {
  stepId: string
  durationMs: number
}

export interface RunInfo {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  durationMs: number
  sizeBytes: number
  sizeMb: number
  steps: StepCounts
  deadLetters: number
  slowestSteps: SlowStep[]
}

export interface RunSummary {
  total: number
  byState: Record<string, number>
  latest: { runId: string; pipelineId: string; state: string; startedAt: string } | null
}

export interface InfoDocument {
  schemaVersion: 1
  project: {
    name: string
    root: string
    configPath: string
    configExists: boolean
    imports: string[]
  }
  config: Record<string, unknown>
  state: {
    root: string
    exists: boolean
    totalBytes: number
    totalMb: number
    entries: SizeEntry[]
    runs: RunSummary
    runList: RunInfo[]
  }
  secrets: {
    envFile: string
    envFilePresent: boolean
    vaultFile: string
    vaultPresent: boolean
    masterKey: 'project' | 'user' | 'default'
  }
  runtime: { node: string; platform: string; arch: string }
}

export interface SecretsPaths {
  projectMasterKey: string
  userMasterKey: string
  projectMasterKeyPresent: boolean
  userMasterKeyPresent: boolean
}

export interface CollectedInfo {
  info: InfoDocument
  warnings: string[]
  secretsPaths: SecretsPaths
}

export interface MeasuredPath {
  exists: boolean
  type: 'dir' | 'file'
  bytes: number
  files: number
}

export interface RunStateSummary {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  runDir: string
  checkpoint?: CheckpointNode
}

export interface RunEventsInfo {
  /** Timestamp of the first event (the original `started` survives resume). */
  firstTs?: number
  stepDoneEvents: number
  uniqueSteps: number
  slowestSteps: SlowStep[]
}
