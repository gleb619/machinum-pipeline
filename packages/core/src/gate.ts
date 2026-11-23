import type { BigIntStats } from 'node:fs'
import { readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { getVariable } from './exchange.js'
import type { Exchange, RunContext } from './types.js'
import { registry } from './uri.js'

/** Artifact fields the gate understands; everything else is ignored. */
export interface GateArtifact {
  verdict?: unknown
  chapters?: { n?: unknown; pass?: unknown }[]
}

export interface GateConfig {
  /** Resolved artifact (URI or path); guaranteed non-empty by the resolver. */
  artifact: string
  /** Branch this stage handles (the gate name). */
  active: string
  /** Force `active` regardless of the recorded verdict. */
  forced: boolean
}

export interface GatePlan {
  /** The configured artifact (URI or path), as resolved from the config chain. */
  artifact: string
  /** Verdict read from the artifact (`'missing'` when absent/unreadable). */
  verdict: string
  active: string
  forced: boolean
  /** True when the stage must do nothing at all. */
  skip: boolean
  /** Chapter number -> `pass` as measured by the producing stage. */
  chapters: Map<number, boolean>
}

/** Per-call overrides merged from variable/meta/URI params. */
export interface GateOverrides {
  artifact?: string
  force?: boolean
}

/** Custom bus channel carrying one decision per run attempt. */
export const GATE_EVENT = 'gate'

export interface GateEventPayload {
  artifact: string
  active: string
  verdict: string
  forced: boolean
  skip: boolean
  chapters: { total: number; failing: number }
}

const URI_WITH_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

interface CacheEntry {
  mtimeNs: bigint
  size: bigint
  artifact: GateArtifact
}

const artifactCache = new Map<string, CacheEntry>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** Upper-case gate name with every non-alphanumeric character replaced by `_`. */
function envGateName(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, '_')
}

function envView(ctx: { run: RunContext }): Record<string, string | undefined> {
  return { ...process.env, ...ctx.run.global.env }
}

function settingString(settings: Record<string, unknown>, key: string): string | undefined {
  return nonEmptyString(settings[key])
}

function resolveForced(
  name: string,
  envName: string,
  env: Record<string, string | undefined>,
  settings: Record<string, unknown>,
  override: boolean | undefined,
): boolean {
  if (typeof override === 'boolean') return override

  const fromEnv = env[`MT_GATE_${envName}_FORCE`]
  if (fromEnv === 'true') return true
  if (fromEnv === 'false') return false

  const fromSettings = settings[`gates.${name}.force`]
  if (typeof fromSettings === 'boolean') return fromSettings

  const forceEnv = settings[`gates.${name}.forceEnv`]
  const forceValue = settings[`gates.${name}.forceValue`]
  if (typeof forceEnv === 'string' && forceEnv !== '' && env[forceEnv] === forceValue) return true

  return false
}

/**
 * Resolve the gate config from overrides, env and settings. Runtime only, first wins.
 * Throws when no artifact is configured anywhere in the chain.
 */
export function resolveGateConfig(
  name: string,
  overrides: GateOverrides | undefined,
  ctx: { run: RunContext },
): GateConfig {
  const settings = ctx.run.global.settings
  const env = envView(ctx)
  const envName = envGateName(name)

  const artifact =
    nonEmptyString(overrides?.artifact) ??
    nonEmptyString(env[`MT_GATE_${envName}_ARTIFACT`]) ??
    settingString(settings, `gates.${name}.artifact`)

  if (!artifact) {
    throw new Error(
      [
        `Gate '${name}': no artifact configured. Resolution chain:`,
        `exchange variable 'gate.artifact' -> meta.gate.artifact -> URI param 'artifact' ->`,
        `env MT_GATE_${envName}_ARTIFACT -> settings["gates.${name}.artifact"].`,
        `Set settings["gates.${name}.artifact"] in mt.json or export MT_GATE_${envName}_ARTIFACT.`,
      ].join(' '),
    )
  }

  return {
    artifact,
    active: name,
    forced: resolveForced(name, envName, env, settings, overrides?.force),
  }
}

/** Pure projection of an artifact onto the gate decision. */
export function resolveGate(artifact: GateArtifact | undefined, config: GateConfig): GatePlan {
  const rawVerdict = artifact?.verdict
  const verdict = typeof rawVerdict === 'string' && rawVerdict !== '' ? rawVerdict : 'missing'

  const chapters = new Map<number, boolean>()
  const rows = Array.isArray(artifact?.chapters) ? artifact.chapters : []
  for (const row of rows) {
    if (!isRecord(row)) continue
    const n = row.n
    if (typeof n !== 'number' || !Number.isFinite(n)) continue
    chapters.set(n, row.pass !== false)
  }

  return {
    artifact: config.artifact,
    verdict,
    active: config.active,
    forced: config.forced,
    skip: !config.forced && verdict !== config.active,
    chapters,
  }
}

/** True when chapter `n` still needs work under this plan. */
export function gateNeedsWork(plan: GatePlan, n: number): boolean {
  if (plan.forced) return true
  return plan.chapters.get(n) !== true
}

function overridesFrom(value: unknown): GateOverrides {
  if (!isRecord(value)) return {}
  const overrides: GateOverrides = {}
  const artifact = nonEmptyString(value.artifact)
  if (artifact !== undefined) overrides.artifact = artifact
  if (typeof value.force === 'boolean') overrides.force = value.force
  return overrides
}

function mergeOverrides(...parts: Array<GateOverrides | undefined>): GateOverrides | undefined {
  const merged: GateOverrides = {}
  let present = false
  for (const part of parts) {
    if (!part) continue
    if (merged.artifact === undefined && part.artifact !== undefined) {
      merged.artifact = part.artifact
      present = true
    }
    if (merged.force === undefined && part.force !== undefined) {
      merged.force = part.force
      present = true
    }
  }
  return present ? merged : undefined
}

function resolveArtifactPath(artifact: string, ctx: { run: RunContext }): string {
  let expanded = artifact
  try {
    expanded = registry.expandAliases(artifact, ctx.run.global.settings)
  } catch {
    expanded = artifact
  }
  const projectRoot = ctx.run.global.project?.root || process.cwd()
  const path = URI_WITH_SCHEME.test(expanded) ? registry.parse(expanded).path : expanded
  return resolve(projectRoot, path)
}

function readArtifact(path: string): GateArtifact | undefined {
  let stats: BigIntStats
  try {
    stats = statSync(path, { bigint: true })
  } catch {
    return undefined
  }

  const cached = artifactCache.get(path)
  if (cached && cached.mtimeNs === stats.mtimeNs && cached.size === stats.size) {
    return cached.artifact
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined

  const artifact: GateArtifact = {}
  if (parsed.verdict !== undefined) artifact.verdict = parsed.verdict
  if (Array.isArray(parsed.chapters)) {
    artifact.chapters = parsed.chapters as { n?: unknown; pass?: unknown }[]
  }
  artifactCache.set(path, { mtimeNs: stats.mtimeNs, size: stats.size, artifact })
  return artifact
}

/**
 * Resolve the config, read the artifact file and project it onto a plan. Exchange
 * variable/meta overrides are read first, then the per-call URI overrides. The parsed
 * artifact is cached by `(path, mtimeNs, size)`; a missing file is never cached.
 */
export function readGatePlan(
  name: string,
  exchange: Exchange<unknown> | undefined,
  ctx: { run: RunContext },
  uriOverrides?: GateOverrides,
): GatePlan {
  const fromVariable = overridesFrom(exchange ? getVariable(exchange, 'gate') : undefined)
  const fromMeta = overridesFrom(exchange?.meta?.gate)
  const overrides = mergeOverrides(fromVariable, fromMeta, uriOverrides)

  const config = resolveGateConfig(name, overrides, ctx)
  const artifact = readArtifact(resolveArtifactPath(config.artifact, ctx))
  return resolveGate(artifact, config)
}
