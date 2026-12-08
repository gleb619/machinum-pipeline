/**
 * Client shapes for `GET /api/skill` (T380).
 *
 * The response carries the agent skill text, its SHA-256, the install targets `mt skill` writes
 * and whether the bundled CLI copy still matches `docs/SKILL.md`.
 */

import { apiFetch } from './api'

export interface SkillInstallTarget {
  name: 'agents' | 'claude' | 'codex' | 'opencode'
  dir: string
  command: string
}

export type SkillDriftStatus = 'ok' | 'drift' | 'unknown'

export type SkillSourceKind = 'doc' | 'bundled'

export interface SkillDrift {
  status: SkillDriftStatus
  detail: string
}

export interface SkillSurface {
  schemaVersion: 1
  source: string
  sourceKind: SkillSourceKind
  available: boolean
  version: string | null
  text: string
  hash: string | null
  bytes: number
  drift: SkillDrift
  installTargets: SkillInstallTarget[]
}

export const SKILL_SURFACE_TIMEOUT_MS = 10_000

export const SKILL_SURFACE_TIMEOUT_MESSAGE = 'The agent skill did not answer within 10 s'

export const SKILL_SCHEMA_VERSION = 1

export async function fetchSkillSurface(): Promise<SkillSurface> {
  let res: Response
  try {
    res = await apiFetch('/api/skill', { signal: AbortSignal.timeout(SKILL_SURFACE_TIMEOUT_MS) })
  } catch (failure) {
    if (failure instanceof Error && failure.name === 'TimeoutError') {
      throw new Error(SKILL_SURFACE_TIMEOUT_MESSAGE)
    }
    throw failure
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const surface = (await res.json()) as SkillSurface
  if (surface.schemaVersion !== SKILL_SCHEMA_VERSION) {
    throw new Error(`Unsupported skill schema version: ${String(surface.schemaVersion)}`)
  }
  return surface
}
