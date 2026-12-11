import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  DEFAULT_MT_CONFIG,
  type MtConfig,
  type ToolContext,
  type Vault,
  isSecretRef,
  loadVault,
  readMtConfigSync,
  resolveVaultRef,
} from '@mt/core'
import { runProbes } from './probes.js'
import { configuredStages, discoverStages } from './stages.js'
import type {
  DoctorBackend,
  DoctorCandidate,
  DoctorCheck,
  DoctorCounts,
  DoctorDocument,
  DoctorOptions,
  DoctorProbe,
  DoctorStage,
  DoctorStatus,
  DoctorTools,
  DoctorToolsLoader,
} from './types.js'

async function loadToolsPackage(): Promise<DoctorTools> {
  // @ts-ignore -- @mt/tools is an optional devDependency; typecheck must pass without its dist.
  return (await import('@mt/tools')) as DoctorTools
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function check(id: string, status: DoctorStatus, message: string, stage?: string): DoctorCheck {
  return { id, status, message, ...(stage !== undefined ? { stage } : {}) }
}

function countsOf(checks: readonly DoctorCheck[]): DoctorCounts {
  const counts: DoctorCounts = { ok: 0, warn: 0, fail: 0 }
  for (const entry of checks) counts[entry.status] += 1
  return counts
}

function modelEnvVar(stage: string): string {
  return `MT_LLM_MODEL_${stage.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`
}

function stageModel(
  stage: string,
  fallback: string,
  settings: Record<string, unknown>,
  env: Record<string, string | undefined>,
): string {
  const fromEnv = env[modelEnvVar(stage)]?.trim()
  if (fromEnv) return fromEnv
  const fromFile = settings[`llm.model.${stage}`]
  return typeof fromFile === 'string' && fromFile.trim() !== '' ? fromFile.trim() : fallback
}

function importChecks(configPath: string): DoctorCheck[] {
  let imports: unknown
  try {
    imports = (JSON.parse(readFileSync(configPath, 'utf-8')) as { imports?: unknown }).imports
  } catch {
    return []
  }
  if (!Array.isArray(imports) || imports.length === 0) return [check('imports', 'ok', 'none')]
  const dir = dirname(configPath)
  const entries = imports.filter((entry): entry is string => typeof entry === 'string')
  if (entries.length === 0) return [check('imports', 'ok', 'none')]
  const parts = entries.map((entry) =>
    existsSync(resolve(dir, entry)) ? entry : `${entry} (missing, optional)`,
  )
  return [check('imports', 'ok', parts.join(', '))]
}

async function loadDoctorVault(
  root: string,
  env: Record<string, string | undefined>,
  checks: DoctorCheck[],
): Promise<Vault | undefined> {
  try {
    const vault = await loadVault(root, env, {
      onResolveError: (name, error) =>
        checks.push(check('vault-secret', 'warn', `${name}: ${error.message}`)),
    })
    const entries = Object.keys(vault.entries).length
    checks.push(check('vault', 'ok', `loaded (${entries} entries)`))
    return vault
  } catch (error) {
    checks.push(check('vault', 'fail', messageOf(error)))
    return undefined
  }
}

/** Secret refs the lenient load left unresolved (its store was absent). */
function unresolvedSecretChecks(vault: Vault | undefined): DoctorCheck[] {
  if (!vault) return []
  const checks: DoctorCheck[] = []
  for (const [name, entry] of Object.entries(vault.entries)) {
    const refs = [entry.apiKey, ...(entry.apiKeys ?? [])].filter(
      (value): value is string => value !== undefined && isSecretRef(value),
    )
    if (refs.length > 0) {
      checks.push(check('vault-secret', 'warn', `${name}: unresolved ${refs.join(', ')}`))
    }
  }
  return checks
}

function vaultRefCheck(
  label: string,
  ref: string,
  vault: Vault | undefined,
  stage?: string,
): DoctorCheck {
  if (!vault) {
    return check('vault-ref', 'fail', `${label}: ref "${ref}" but no vault is loaded`, stage)
  }
  try {
    resolveVaultRef(vault, ref)
    return check('vault-ref', 'ok', `${label}: ${ref}`, stage)
  } catch (error) {
    return check('vault-ref', 'fail', `${label}: ${messageOf(error)}`, stage)
  }
}

function candidateOf(spec: {
  id: string
  provider?: string
  model?: string
  baseUrl?: string
  use?: string
}): DoctorCandidate {
  return {
    id: spec.id,
    ...(spec.provider === 'router' || spec.provider === 'ollama'
      ? { provider: spec.provider }
      : {}),
    ...(spec.model !== undefined ? { model: spec.model } : {}),
    ...(spec.baseUrl !== undefined ? { baseUrl: spec.baseUrl } : {}),
    ...(spec.use !== undefined ? { use: spec.use } : {}),
  }
}

function readStageCandidates(
  tools: DoctorTools,
  stage: string,
  env: Record<string, string | undefined>,
  configPath: string,
  vault: Vault | undefined,
  checks: DoctorCheck[],
): DoctorCandidate[] {
  try {
    const candidates = tools.readCandidates(stage, env, configPath).map(candidateOf)
    for (const candidate of candidates) {
      if (candidate.use) {
        checks.push(vaultRefCheck(`candidate ${candidate.id}`, candidate.use, vault, stage))
      }
    }
    return candidates
  } catch (error) {
    checks.push(check('candidates', 'fail', messageOf(error), stage))
    return []
  }
}

function probeMessage(probe: DoctorProbe): string {
  if (probe.ok) {
    return `status=${probe.status} latencyMs=${probe.latencyMs} contentChars=${probe.contentChars}`
  }
  return `status=${probe.status} ${probe.reason ?? 'failed'}`
}

export async function collectDoctor(
  root: string,
  options: DoctorOptions,
  env: Record<string, string | undefined> = process.env,
  loadTools: DoctorToolsLoader = loadToolsPackage,
): Promise<DoctorDocument> {
  const configPath = join(root, 'mt.json')
  const checks: DoctorCheck[] = []
  const stages: DoctorStage[] = []
  const backend: DoctorBackend = { tool: 'unknown', model: 'unknown' }

  let config: Partial<MtConfig>
  try {
    config = readMtConfigSync(root)
  } catch (error) {
    checks.push(check('config', 'fail', messageOf(error)))
    return documentOf(root, configPath, options.probe, backend, checks, stages, {})
  }
  const configPresent = existsSync(configPath)
  checks.push(
    check(
      'config',
      configPresent ? 'ok' : 'warn',
      configPresent ? 'mt.json parsed' : 'mt.json not found; defaults apply',
    ),
  )
  checks.push(...importChecks(configPath))

  const vault = await loadDoctorVault(root, env, checks)
  checks.push(...unresolvedSecretChecks(vault))

  let tools: DoctorTools | undefined
  try {
    tools = await loadTools()
  } catch (error) {
    checks.push(check('tools', 'warn', `@mt/tools unavailable: ${messageOf(error)}`))
  }

  if (tools) {
    try {
      const llm = tools.readLlmConfig(env, configPath)
      backend.tool = llm.tool
      backend.model = llm.model
      if (llm.use) backend.use = llm.use
      checks.push(check('backend', 'ok', `${llm.tool} / ${llm.model}`))
    } catch (error) {
      checks.push(check('backend', 'fail', messageOf(error)))
    }
  }
  if (backend.use) {
    checks.push(vaultRefCheck('backend', backend.use, vault))
  }

  const settings = (config.settings ?? {}) as Record<string, unknown>
  const pipelineFiles = Array.isArray(config.pipelines)
    ? config.pipelines.filter((entry): entry is string => typeof entry === 'string')
    : []
  const discovery = await discoverStages(root, pipelineFiles)
  for (const failure of discovery.failures) {
    checks.push(check('pipeline', 'fail', `${failure.file}: ${failure.error}`))
  }

  const declared = new Map<string, { file?: string; pipelineId: string }>()
  for (const stage of discovery.stages) {
    declared.set(stage.name, { file: stage.file, pipelineId: stage.pipelineId })
  }
  for (const name of configuredStages(settings)) {
    if (!declared.has(name)) declared.set(name, { pipelineId: name })
  }
  if (declared.size === 0) checks.push(check('stages', 'warn', 'no stages found'))

  for (const [name, source] of declared) {
    const model = stageModel(name, backend.model, settings, env)
    const candidates = tools ? readStageCandidates(tools, name, env, configPath, vault, checks) : []
    stages.push({
      name,
      ...(source.file !== undefined ? { file: source.file } : {}),
      pipelineId: source.pipelineId,
      backend: backend.tool,
      model,
      ...(backend.use !== undefined ? { use: backend.use } : {}),
      candidates,
    })
    checks.push(check('stage', 'ok', `backend=${backend.tool} model=${model}`, name))
  }

  if (options.probe && tools) {
    await attachProbes(tools, root, env, settings, vault, checks, stages)
  }

  return documentOf(root, configPath, options.probe, backend, checks, stages, config)
}

async function attachProbes(
  tools: DoctorTools,
  root: string,
  env: Record<string, string | undefined>,
  settings: Record<string, unknown>,
  vault: Vault | undefined,
  checks: DoctorCheck[],
  stages: DoctorStage[],
): Promise<void> {
  const ctx = {
    run: {
      global: { settings, env, ...(vault ? { vault } : {}), project: { root } },
    },
  } as unknown as ToolContext
  const run = await runProbes(tools, ctx, stages)
  if (run.skippedMock) {
    checks.push(check('probe', 'ok', 'mock backend: completion probe skipped (offline)'))
  }
  for (const stage of stages) {
    const probe = run.stage.get(stage.name)
    if (probe) {
      stage.probe = probe
      checks.push(check('probe', probe.ok ? 'ok' : 'fail', probeMessage(probe), stage.name))
    }
    for (const candidate of stage.candidates) {
      const result = run.candidate.get(`${stage.name}|${candidate.id}`)
      if (result) {
        checks.push(
          check(
            'probe-candidate',
            result.ok ? 'ok' : 'fail',
            `${candidate.id}: ${probeMessage(result)}`,
            stage.name,
          ),
        )
      }
    }
  }
}

function documentOf(
  root: string,
  configPath: string,
  probed: boolean,
  backend: DoctorBackend,
  checks: DoctorCheck[],
  stages: DoctorStage[],
  config: Partial<MtConfig>,
): DoctorDocument {
  return {
    schemaVersion: 1,
    command: 'mt doctor',
    project: {
      name: config.project?.name ?? DEFAULT_MT_CONFIG.project.name,
      root,
      configPath,
    },
    probed,
    backend,
    counts: countsOf(checks),
    checks,
    stages,
  }
}
