import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { type ToolContext, type Vault, loadVault, readMtConfigSync } from '@mt/core'
import {
  type CandidateSpec,
  type LlmConfigLayer,
  type LlmProbeResult,
  OLLAMA_BASE_URL,
  listModelIds,
  listOllamaModels,
  modelListTarget,
  ollamaHealth,
  probeCandidate,
  probeLlmConfig,
  readCandidates,
  readLlmConfig,
} from '@mt/tools'
import { assertFreeModel, modelEnvVar } from './lib/llm.js'

/**
 * Prints which backend/model the practical pipes will use and, for a real backend, whether the
 * configured stages answer. The probe primitives live in `@mt/tools` (`llm-probe.ts`); this
 * script keeps the sample policy (free ids only) and its row output.
 *
 *   pnpm run check-llm
 *
 * A key is never printed; the vault is read through `@mt/core` (`loadVault`), never by hand.
 */
const ROOT = import.meta.dirname
const STAGES = ['summary', 'ner', 'preprocess', 'translate'] as const
const FREE_SUFFIX = ':free'
// Thinking models fill `reasoning` before `content`; 512 tokens routinely truncates before any
// content appears, which the probe would report as a false FAIL.
const PROBE_OPTIONS = { maxTokens: 2048, timeoutMs: 120_000 }
const LIST_TIMEOUT_MS = 3_000

const configPath = resolve(ROOT, 'mt.json')
const config = readLlmConfig(process.env, configPath)
const settings = readMtConfigSync(ROOT).settings ?? {}
console.log(`backend: ${config.tool}`)
console.log(`model:   ${config.model}`)

/** Per-stage scored candidates (`llm.candidates.<stage>` / `MT_CANDIDATES_JSON`). */
const candidatesByStage: Array<[string, CandidateSpec[]]> = (() => {
  try {
    return STAGES.map((stage) => [stage, readCandidates(stage, process.env, configPath)])
  } catch (err) {
    console.error(messageOf(err))
    process.exit(1)
  }
})()
const hasCandidates = candidatesByStage.some(([, list]) => list.length > 0)

if (config.tool === 'mock') {
  console.log(
    'backend mock is offline: nothing to probe (set MT_LLM_TOOL=router to check free models).',
  )
  if (hasCandidates) process.exit((await reportCandidates(await candidateCtx())) ? 0 : 1)
  process.exit(0)
}

if (config.tool === 'ollama') {
  const url = process.env.MT_OLLAMA_URL ?? String(settings['llm.baseUrl'] ?? OLLAMA_BASE_URL)
  console.log(`url:     ${url}`)
  const health = await ollamaHealth(url)
  if (!health.ok) {
    console.error(`server not reachable: ${health.error} (SSH tunnel up? URL right?)`)
    process.exit(1)
  }
  console.log(`server:  ollama ${health.version ?? '?'}`)
  const names = (await listOllamaModels(url)).map((model) => model.name)
  console.log(`models:  ${names.join(', ') || '(none)'}`)
  if (!names.includes(config.model)) {
    console.error(`model '${config.model}' is not on the server (ollama pull ${config.model})`)
    process.exit(1)
  }
  console.log('ok')
  if (hasCandidates) process.exit((await reportCandidates(await candidateCtx())) ? 0 : 1)
  process.exit(0)
}

const vaultRoot = findVaultRoot(ROOT)
const vault = await loadVault(vaultRoot, process.env)
console.log(`vault:   resolved (${Object.keys(vault.entries).length} entries)`)

const ctx = makeCtx(vault)
await reportFreeIds(ctx)

const probes = new Map<string, Promise<LlmProbeResult>>()
let failed = false
for (const stage of STAGES) {
  const model = stageModel(stage)
  try {
    assertFreeModel(config.tool, model, modelEnvVar(stage))
  } catch (err) {
    failed = true
    console.log(row(stage, model, 0, 0, 0, 0, false, messageOf(err)))
    continue
  }
  let probe = probes.get(model)
  if (!probe) {
    probe = probeLlmConfig(ctx, stageLayer(model), PROBE_OPTIONS)
    probes.set(model, probe)
  }
  const result = await probe
  if (!result.ok) failed = true
  console.log(
    row(
      stage,
      model,
      result.status,
      result.latencyMs,
      result.contentChars,
      result.reasoningChars,
      result.ok,
      result.reason,
    ),
  )
}

if (hasCandidates && !(await reportCandidates(ctx))) failed = true

console.log(
  failed
    ? 'RESULT: FAIL - at least one configured stage model did not answer'
    : 'RESULT: PASS - every configured stage model answered on free ids',
)
process.exit(failed ? 1 : 0)

function stageLayer(model: string): LlmConfigLayer {
  return { model, ...(config.use ? { use: config.use } : {}) }
}

/** Stage model: `MT_LLM_MODEL_<STAGE>` -> `settings["llm.model.<stage>"]` -> resolved fallback. */
function stageModel(stage: string): string {
  const fromEnv = process.env[modelEnvVar(stage)]?.trim()
  if (fromEnv) return fromEnv
  const fromFile = settings[`llm.model.${stage}`]
  if (typeof fromFile === 'string' && fromFile.trim() !== '') return fromFile.trim()
  return config.model
}

/** The nearest ancestor holding the project vault (`MT_VAULT` / `MT_HOME` still win). */
function findVaultRoot(start: string): string {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, '.mt', 'vault.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

function makeCtx(vault?: Vault): ToolContext {
  return {
    run: {
      global: { settings, env: {}, ...(vault ? { vault } : {}), project: { root: ROOT } },
    },
  } as unknown as ToolContext
}

async function reportFreeIds(ctx: ToolContext): Promise<void> {
  const target = modelListTarget(ctx, stageLayer(config.model), process.env)
  try {
    const ids = await listModelIds(
      `${target.baseUrl.replace(/\/+$/, '')}${target.path}`,
      target.apiKey,
      { timeoutMs: LIST_TIMEOUT_MS },
    )
    const free = ids.filter((id) => id.endsWith(FREE_SUFFIX))
    console.log(`${target.label}: ${target.baseUrl} (${ids.length} ids, ${free.length} free)`)
    if (free.length > 0) console.log(`free:    ${free.join(', ')}`)
  } catch (err) {
    console.log(
      `${target.label}: ${target.baseUrl} unreachable (${messageOf(err)}); free checked by id suffix`,
    )
  }
}

/** Tool context for candidate probes on the mock/ollama paths (vault best-effort). */
async function candidateCtx(): Promise<ToolContext> {
  const vault = await loadVault(findVaultRoot(ROOT), process.env).catch(() => undefined)
  return makeCtx(vault)
}

/** One probe row per configured candidate; false when any candidate is broken. */
async function reportCandidates(ctx: ToolContext): Promise<boolean> {
  let ok = true
  for (const [stage, list] of candidatesByStage) {
    for (const [index, candidate] of list.entries()) {
      const probe = await probeCandidate(ctx, candidate, PROBE_OPTIONS)
      const model = probe.resolved?.model ?? candidate.model ?? '?'
      if (!probe.result.ok) ok = false
      console.log(
        candidateRow(stage, index, candidate, model, probe.reachable ? 'yes' : 'no', probe.result),
      )
    }
  }
  return ok
}

function row(
  stage: string,
  model: string,
  status: number,
  latencyMs: number,
  contentChars: number,
  reasoningChars: number,
  ok: boolean,
  reason?: string,
): string {
  const free = model.endsWith(FREE_SUFFIX) ? 'yes' : 'no'
  const verdict = ok ? 'PASS' : `FAIL ${reason ?? ''}`.trim()
  return `stage=${stage} model=${model} free=${free} status=${status} latencyMs=${latencyMs} contentChars=${contentChars} reasoningChars=${reasoningChars} ${verdict}`
}

function candidateRow(
  stage: string,
  index: number,
  candidate: CandidateSpec,
  model: string,
  reachable: string,
  result: LlmProbeResult,
): string {
  const free = candidate.provider === 'ollama' ? 'n/a' : model.endsWith(FREE_SUFFIX) ? 'yes' : 'no'
  const verdict = result.ok ? 'PASS' : `FAIL ${result.reason ?? ''}`.trim()
  return `stage=${stage} candidate=${index} tool=${candidate.provider ?? '?'} model=${model} free=${free} reachable=${reachable} status=${result.status} latencyMs=${result.latencyMs} contentChars=${result.contentChars} reasoningChars=${result.reasoningChars} ${verdict}`
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
