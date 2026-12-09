export type DoctorStatus = 'ok' | 'warn' | 'fail'

export interface DoctorCheck {
  id: string
  status: DoctorStatus
  message: string
  stage?: string
}

export interface DoctorCandidate {
  id: string
  provider?: 'router' | 'ollama'
  model?: string
  baseUrl?: string
  use?: string
}

export interface DoctorProbe {
  ok: boolean
  status: number
  latencyMs: number
  contentChars: number
  reasoningChars: number
  reason?: string
}

export interface DoctorStage {
  name: string
  file?: string
  pipelineId: string
  backend: string
  model: string
  use?: string
  candidates: DoctorCandidate[]
  probe?: DoctorProbe
}

export interface DoctorBackend {
  tool: string
  model: string
  use?: string
}

export interface DoctorCounts {
  ok: number
  warn: number
  fail: number
}

export interface DoctorDocument {
  schemaVersion: 1
  command: 'mt doctor'
  project: {
    name: string
    root: string
    configPath: string
  }
  probed: boolean
  backend: DoctorBackend
  counts: DoctorCounts
  checks: DoctorCheck[]
  stages: DoctorStage[]
}

export interface DoctorOptions {
  json: boolean
  probe: boolean
}
