/**
 * Single LLM config point of a pipeline (shared by the samples).
 *
 * - `MT_LLM_TOOL` picks the backend: `router` | `openrouter-free` | `openrouter-pool` |
 *   `ollama` | `mock` (default `mock` - offline, no API key, no router).
 * - `MT_LLM_MODEL` picks the model (default: the backend's own model).
 * - `MT_LLM_USE` / `settings.llm.use` = `vault://<entry>[/<model>]` | `@vault/<entry>[/<model>]`
 *   routes the chosen backend through a vault entry (endpoint, keys, model; see docs/guiding/vault.md).
 *   Without an explicit `MT_LLM_MODEL` / `settings.llm.model`, the vault model is used. The picked
 *   backend pins its provider next to the ref, so an entry of another provider (e.g. a paid
 *   `openrouter` ref left in `mt.local.json` while `MT_LLM_TOOL=ollama`) fails before any request.
 * - `mt.json` -> `settings.llm.tool` / `settings.llm.model` are the file-based fallback;
 *   the env vars win over them. Files listed in `mt.json` -> `imports` (a gitignored
 *   `mt.local.json`) are merged in first, so local settings override the committed ones.
 *
 * Everything the pipeline sends to an LLM (schema-doc extractors, chapter translators,
 * typo fix, line translation) goes through the returned {@link LlmChoice}.
 * Pass `configPath` (the project's mt.json); the default is `./mt.json` of the cwd.
 */
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  createExchange,
  defineTool,
  itemOf,
  parseVaultRef,
  readMtConfigSync,
  withItem,
} from '@mt/core'
import type { ComposableTool, Exchange, Tool, ToolContext } from '@mt/core'
import { CANDIDATE_ALLOW_PAID_ENV, CANDIDATE_FREE_SUFFIX } from '../constants.js'
import type { SchemaDocLlmCall } from '../normalization/schema/llm.js'
import type { CandidateSpec } from '../normalization/scored-stage.js'
import {
  type LlmProvider,
  exchangeConfigBag,
  readCtx,
  resolveLlmConfigFromCtx,
} from './llm-config.js'
import {
  type GateInput,
  type GateOutput,
  type GateSlot,
  type GateState,
  type MockSource,
  llmGate,
  mockLlmCall,
} from './llm-gate.js'
import { OLLAMA_MODEL, ollamaTool } from './ollama-tool.js'
import { openrouterFree } from './openrouter-free.js'
import { openrouterPool } from './openrouter-pool-tool.js'
import {
  type QuotaPlan,
  assertQuota,
  checkOpenrouterQuota,
  expectedRequestsFromEnv,
  quotaGuardEnabled,
} from './openrouter-quota.js'
import type { ChatCompletionInput, ChatCompletionOutput } from './openrouter-tool.js'
import {
  type TranslateInput,
  type TranslateOutput,
  translateNormalize,
  translateToOutput,
} from './translate-text.js'

/** Backends selectable with `MT_LLM_TOOL`. */
export const LLM_TOOLS = ['router', 'openrouter-free', 'openrouter-pool', 'ollama', 'mock'] as const

export type LlmTool = (typeof LLM_TOOLS)[number]

/** Model per backend, used when neither `MT_LLM_MODEL` nor mt.json sets one. */
// constants-allow: typed with a module-local type
const DEFAULT_MODELS: Record<LlmTool, string> = {
  router: 'openai/gpt-4o-mini',
  'openrouter-free': 'openrouter/free',
  'openrouter-pool': 'openrouter/free',
  ollama: OLLAMA_MODEL,
  mock: 'mock',
}

/**
 * Provider each backend talks to. Pinned on the gate input together with a vault ref, so an
 * `llm.use` entry of another provider (e.g. a paid router left in a gitignored `mt.local.json`)
 * fails in `resolveLlmConfig` instead of silently re-routing the picked backend. `mock` is
 * offline and has no provider.
 */
// constants-allow: typed with a module-local type
const TOOL_PROVIDERS: Partial<Record<LlmTool, LlmProvider>> = {
  router: 'router',
  'openrouter-free': 'openrouter',
  'openrouter-pool': 'openrouter',
  ollama: 'ollama',
}

/** Effective LLM configuration (backend + model). */
export interface LlmConfig {
  /** Selected backend. */
  tool: LlmTool
  /** Model used by the selected backend. */
  model: string
  /** Vault ref (`MT_LLM_USE` / `settings.llm.use`); set only when configured. */
  use?: string
}

/** The picked backend, wired for every LLM-backed tool of the pipeline. */
export interface LlmChoice {
  /** Selected backend (`MT_LLM_TOOL`). */
  tool: LlmTool
  /** Model in use (`MT_LLM_MODEL` or the backend default). */
  model: string
  /** The backend gate (slots `prepare -> fit -> call -> parse -> emit`). */
  gate: ComposableTool<GateInput, GateOutput, GateSlot>
  /** `call` backend for the schema-doc tools (summary / entities / schema). */
  schemaCall: SchemaDocLlmCall
  /** `translate` slot for the chapter translators (title / paragraph). */
  translate: Tool<TranslateInput, TranslateOutput>
}

export interface PickLlmToolOptions {
  /** Environment to read `MT_LLM_TOOL` / `MT_LLM_MODEL` from. Default: `process.env`. */
  env?: Record<string, string | undefined>
  /** Scripted answers of the offline `mock` backend. */
  mockSource?: MockSource
  /** mt.json to read `settings.llm.*` from. Default: `./mt.json` of the cwd. */
  configPath?: string
  /**
   * Requests the run is expected to send (e.g. chapters x requests per chapter). Default:
   * `MT_QUOTA_EXPECTED_REQUESTS`, then the smallest pre-flight. `0` disables the guard.
   */
  expectedRequests?: number
  /** Replace HTTP for the pre-flight quota check (tests). */
  quotaFetch?: typeof fetch
}

/** Default mt.json: the one in the working directory. */
const defaultConfigPath = () => join(process.cwd(), 'mt.json')

/**
 * `settings` of mt.json, with its `imports` (e.g. a gitignored `mt.local.json`) merged in
 * (empty when the file is missing or malformed).
 */
function readProjectSettings(configPath: string): Record<string, unknown> {
  try {
    return readMtConfigSync(dirname(configPath)).settings ?? {}
  } catch {
    return {}
  }
}

/** `withItem` that keeps a batch's `items` (the pinned input replaces the payload only). */
function withItemKeepItems<I, O>(env: Exchange<I>, item: O): Exchange<O> {
  const next = withItem(env, item)
  return env.items ? ({ ...next, items: env.items } as unknown as Exchange<O>) : next
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function parseTool(value: string): LlmTool {
  const tool = value.trim().toLowerCase()
  if ((LLM_TOOLS as readonly string[]).includes(tool)) return tool as LlmTool
  throw new Error(
    `Unknown LLM tool '${value}' (MT_LLM_TOOL / settings.llm.tool). Valid: ${LLM_TOOLS.join(', ')}`,
  )
}

/**
 * Resolve the LLM configuration: env vars first, then mt.json `settings.llm.*`,
 * then the built-in defaults (`mock` backend, backend default model).
 */
export function readLlmConfig(
  env: Record<string, string | undefined> = process.env,
  configPath: string = defaultConfigPath(),
): LlmConfig {
  const settings = readProjectSettings(configPath)
  const tool = parseTool(env.MT_LLM_TOOL ?? text(settings['llm.tool']) ?? 'mock')
  const use = env.MT_LLM_USE || text(settings['llm.use'])
  const explicit = env.MT_LLM_MODEL ?? text(settings['llm.model'])
  const model =
    explicit ??
    (use ? parseVaultRef(use)?.model : undefined) ??
    (tool === 'ollama' ? env.MT_OLLAMA_MODEL : undefined) ??
    DEFAULT_MODELS[tool]
  return use ? { tool, model, use } : { tool, model }
}

/** Backends a scored candidate may name in `llm.candidates.<stage>`. */
export const CANDIDATE_TOOLS = ['router', 'ollama'] as const

/** Env var carrying a full candidates JSON object (`{"<stage>": [...]}`); wins over the file. */
export const CANDIDATES_ENV = 'MT_CANDIDATES_JSON'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function candidateString(value: unknown, at: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`${at}: expected a string`)
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function parseCandidate(
  stage: string,
  index: number,
  entry: unknown,
  env: Record<string, string | undefined>,
): CandidateSpec {
  const at = `candidates.${stage}[${index}]`
  if (!isRecord(entry)) throw new Error(`${at}: expected an object`)
  if ('apiKey' in entry || 'apiKeys' in entry) {
    throw new Error(`${at}: credentials are not allowed here - use a vault ref ("use") instead`)
  }
  const tool = candidateString(entry.tool, `${at}.tool`)
  if (tool !== 'router' && tool !== 'ollama') {
    throw new Error(`${at}: tool '${String(entry.tool)}' is not ${CANDIDATE_TOOLS.join('|')}`)
  }
  const model = candidateString(entry.model, `${at}.model`)
  const baseUrl = candidateString(entry.baseUrl, `${at}.baseUrl`)
  const use = candidateString(entry.use, `${at}.use`)
  // ollama is a local/self-hosted server and cannot be paid; only router ids need the free guard.
  if (
    tool === 'router' &&
    model !== undefined &&
    !model.endsWith(CANDIDATE_FREE_SUFFIX) &&
    env[CANDIDATE_ALLOW_PAID_ENV] !== '1'
  ) {
    throw new Error(
      `${at}: refusing paid model '${model}': the id must end with '${CANDIDATE_FREE_SUFFIX}', or set ${CANDIDATE_ALLOW_PAID_ENV}=1 for a deliberate paid run`,
    )
  }
  return {
    id: model !== undefined ? `${tool}/${model}` : `${tool}#${index}`,
    provider: tool,
    ...(model !== undefined ? { model } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(use !== undefined ? { use } : {}),
  }
}

/**
 * Scored candidates of one stage (`settings["llm.candidates.<stage>"]` in mt.json /
 * mt.local.json, or the full-JSON env override `MT_CANDIDATES_JSON`). Values carry references
 * only (vault `use` refs, a `/v1` base URL) - an inline key is rejected. A missing key is an
 * empty list; a malformed one is a loud error naming the stage and the array index, because a
 * silent skip would quietly turn scoring back into a single call.
 */
export function readCandidates(
  stage: string,
  env: Record<string, string | undefined> = process.env,
  configPath: string = defaultConfigPath(),
): CandidateSpec[] {
  let raw: unknown
  const override = env[CANDIDATES_ENV]
  if (override !== undefined && override.trim() !== '') {
    let parsed: unknown
    try {
      parsed = JSON.parse(override)
    } catch (err) {
      throw new Error(
        `${CANDIDATES_ENV}: invalid JSON (${err instanceof Error ? err.message : String(err)})`,
      )
    }
    if (!isRecord(parsed)) throw new Error(`${CANDIDATES_ENV}: expected an object keyed by stage`)
    raw = parsed[stage]
  } else {
    raw = readProjectSettings(configPath)[`llm.candidates.${stage}`]
  }
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error(`candidates.${stage}: expected an array`)
  return raw.map((entry, index) => parseCandidate(stage, index, entry, env))
}

interface QuotaGuardOptions {
  expectedRequests: number
  fetchImpl?: typeof fetch
}

const quotaPlans = new Map<string, Promise<QuotaPlan>>()
const fetchIds = new WeakMap<typeof fetch, number>()
let nextFetchId = 1

/** Forget memoized pre-flight quota checks (tests). */
export function resetQuotaPreflight(): void {
  quotaPlans.clear()
}

function fetchIdentity(fetchImpl: typeof fetch | undefined): string {
  if (!fetchImpl) return 'default'
  let id = fetchIds.get(fetchImpl)
  if (id === undefined) {
    id = nextFetchId++
    fetchIds.set(fetchImpl, id)
  }
  return String(id)
}

function cachedQuotaPlan(
  apiKeys: readonly string[],
  baseUrl: string,
  expectedRequests: number,
  fetchImpl: typeof fetch | undefined,
): Promise<QuotaPlan> {
  const keySet = createHash('sha256')
    .update(`${baseUrl}\n${apiKeys.join('\n')}\n${expectedRequests}`)
    .digest('hex')
  const id = `${keySet}\n${fetchIdentity(fetchImpl)}`
  let plan = quotaPlans.get(id)
  if (!plan) {
    plan = checkOpenrouterQuota(apiKeys, expectedRequests, {
      apiUrl: baseUrl,
      ...(fetchImpl ? { fetchImpl } : {}),
    })
    quotaPlans.set(id, plan)
    void plan.catch(() => quotaPlans.delete(id))
  }
  return plan
}

/**
 * Run the free-tier quota pre-flight once per key-set before the first request: refuse a short
 * pool, otherwise proceed (the existing OpenRouterPool round-robins when one key is not enough).
 */
function withQuotaGuard(
  gate: ComposableTool<GateInput, GateOutput, GateSlot>,
  options: QuotaGuardOptions,
): ComposableTool<GateInput, GateOutput, GateSlot> {
  const prepare = gate.slots.prepare as Tool<GateInput, GateState>
  const guarded = defineTool<GateInput, GateState>({
    name: `${gate.name}:quota-guard`,
    version: '1.0.0',
    description: 'Pre-flight OpenRouter free-tier quota check before the first request.',
    async invoke(env, ctx) {
      const input = itemOf(env)
      const config = resolveLlmConfigFromCtx(ctx, {
        input: { ...input.llm, ...(input.model ? { model: input.model } : {}) },
        tool: { provider: 'openrouter' },
        meta: exchangeConfigBag(env),
      })
      if (config.provider === 'openrouter') {
        const plan = await cachedQuotaPlan(
          config.apiKeys,
          config.baseUrl,
          options.expectedRequests,
          options.fetchImpl,
        )
        assertQuota(plan)
        const remaining =
          plan.remainingRequests === Number.POSITIVE_INFINITY
            ? 'unlimited'
            : String(plan.remainingRequests)
        const line = `[quota] expected=${plan.expectedRequests} remaining=${remaining} keys=${plan.keys.length} verdict=${plan.verdict}`
        const logger = readCtx(ctx).logger
        const unreadable = plan.keys.filter((key) => key.error !== undefined).length
        if (unreadable > 0) logger?.warn(`[quota] ${unreadable} key(s) unreadable, counted as 0`)
        if (plan.verdict === 'shard') logger?.warn(line)
        else logger?.info(line)
      }
      return prepare.invoke(env, ctx)
    },
  }) as Tool<unknown, unknown>
  return gate.with({ prepare: guarded })
}

/** The gate of the picked backend. `mock` swaps the `call` slot for a scripted answer. */
function gateFor(
  tool: LlmTool,
  mockSource: MockSource,
  quota?: QuotaGuardOptions,
): ComposableTool<GateInput, GateOutput, GateSlot> {
  switch (tool) {
    case 'openrouter-free':
      return quota ? withQuotaGuard(openrouterFree, quota) : openrouterFree
    case 'openrouter-pool':
      return quota ? withQuotaGuard(openrouterPool, quota) : openrouterPool
    case 'ollama':
      return ollamaTool
    case 'mock':
      return llmGate.with({ call: mockLlmCall(mockSource) })
    default:
      return llmGate
  }
}

/**
 * Pin the picked model on the gate input (the input layer wins over every other layer).
 * With a vault ref and no explicit model, the model is NOT pinned (the vault entry decides)
 * and the ref is passed on the input layer so it reaches the chosen tool. The picked backend's
 * provider is pinned alongside the ref (unless the call input names one), so a vault entry of
 * another provider is a loud resolve-time error rather than a silent re-route.
 */
function withModel(
  gate: ComposableTool<GateInput, GateOutput, GateSlot>,
  model: string,
  vault?: { use: string; pinModel: boolean; provider?: LlmProvider },
): ComposableTool<GateInput, GateOutput, GateSlot> {
  const prepare = gate.slots.prepare as Tool<GateInput, GateState>
  const pinned = defineTool<GateInput, GateState>({
    name: `${gate.name}:prepare`,
    version: '1.0.0',
    description: `Pins the picked model (${model}) on the gate input.`,
    async invoke(env, ctx) {
      if (!vault) return prepare.invoke(withItemKeepItems(env, { ...itemOf(env), model }), ctx)
      const { model: _callerModel, ...rest } = itemOf(env)
      const item: GateInput = {
        ...rest,
        llm: {
          ...(vault.provider ? { provider: vault.provider } : {}),
          ...itemOf(env).llm,
          use: vault.use,
        },
        ...(vault.pinModel ? { model } : {}),
      }
      return prepare.invoke(withItemKeepItems(env, item), ctx)
    },
  })
  return gate.with({ prepare: pinned })
}

/** Run one request through the picked gate and shape it like a chat completion. */
async function callGate(
  gate: ComposableTool<GateInput, GateOutput, GateSlot>,
  input: ChatCompletionInput,
  ctx: ToolContext,
): Promise<ChatCompletionOutput> {
  const res = await gate.invoke(createExchange<GateInput>({ ...input }), ctx)
  const out = itemOf(res)
  return {
    content: out.content,
    model: out.model,
    tokens: out.tokens,
    promptTokens: out.promptTokens,
    completionTokens: out.completionTokens,
    // Dropping this made every truncation look like a clean answer with empty content: the
    // callers' `finishReason === 'length'` guard could never fire through the picked gate.
    finishReason: out.finishReason,
  }
}

/**
 * Translator that reuses the picked gate: its slots run in the usual order, only the
 * input mapping (translate prompts) and the output shape (translated text) are local.
 */
function translateTool(
  gate: ComposableTool<GateInput, GateOutput, GateSlot>,
): Tool<TranslateInput, TranslateOutput> {
  const normalize = translateNormalize()
  const prepare = gate.slots.prepare as Tool<GateInput, GateState>
  const fit = gate.slots.fit as Tool<GateState, GateState>
  const call = gate.slots.call as Tool<GateState, GateState>
  const parse = gate.slots.parse as Tool<GateState, GateState>

  return defineTool<TranslateInput, TranslateOutput>({
    name: 'picked-translate',
    version: '1.0.0',
    description: 'Translates text through the selected LLM backend (MT_LLM_TOOL).',
    async invoke(env, ctx) {
      const gateInput: GateInput = { ...normalize(itemOf(env)) }
      let cur = await prepare.invoke(withItem(env, gateInput), ctx)
      cur = await fit.invoke(cur, ctx)
      cur = await call.invoke(cur, ctx)
      cur = await parse.invoke(cur, ctx)
      return withItem(env, translateToOutput(itemOf(cur) as unknown as GateState<TranslateInput>))
    },
  })
}

/**
 * The offline mock backend as an {@link LlmChoice} (scripted answers, no network) -
 * the building block of process-level mock installs (`mockLlm` in `llm-install.ts`).
 */
export function mockLlmChoice(mockSource: MockSource = ['mock'], model = 'mock'): LlmChoice {
  const gate = withModel(gateFor('mock', mockSource), model)
  return {
    tool: 'mock',
    model,
    gate,
    schemaCall: (input, ctx) => callGate(gate, input, ctx),
    translate: translateTool(gate),
  }
}

/**
 * Pick the LLM backend and wire it for every LLM-backed tool of the pipeline.
 *
 * ```ts
 * const llm = pickLlmTool()
 * const summary = createSummaryTool({ model: llm.model, call: llm.schemaCall })
 * const titles = createTitleTranslator({ translate: llm.translate })
 * ```
 */
export function pickLlmTool(options: PickLlmToolOptions = {}): LlmChoice {
  const config = readLlmConfig(
    options.env ?? process.env,
    options.configPath ?? defaultConfigPath(),
  )
  const env = options.env ?? process.env
  const configPath = options.configPath ?? defaultConfigPath()
  const expectedRequests = options.expectedRequests ?? expectedRequestsFromEnv(env)
  const quota =
    expectedRequests > 0 && quotaGuardEnabled(env)
      ? { expectedRequests, ...(options.quotaFetch ? { fetchImpl: options.quotaFetch } : {}) }
      : undefined
  const pinModel = Boolean(env.MT_LLM_MODEL ?? text(readProjectSettings(configPath)['llm.model']))
  const gate = withModel(
    gateFor(config.tool, options.mockSource ?? ['mock'], quota),
    config.model,
    config.use ? { use: config.use, pinModel, provider: TOOL_PROVIDERS[config.tool] } : undefined,
  )
  return {
    tool: config.tool,
    model: config.model,
    gate,
    schemaCall: (input, ctx) => callGate(gate, input, ctx),
    translate: translateTool(gate),
  }
}
