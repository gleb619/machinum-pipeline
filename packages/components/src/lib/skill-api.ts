/**
 * Client shapes for `GET /api/skill` (T380).
 *
 * The response carries the agent skill text, its SHA-256, the install targets `mt skill` writes
 * and whether the bundled CLI copy still matches `docs/SKILL.md`.
 */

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

export async function fetchSkillSurface(): Promise<SkillSurface> {
  const res = await fetch('/api/skill')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as SkillSurface
}
