import type { ToolContext } from '@mt/core'
import { PROBE_REDACTIONS } from '../constants.js'
import type { CandidateSpec } from '../normalization/scored-stage.js'
import { chatPathFor } from './llm-client.js'
import {
  DEFAULT_ROUTER_URL,
  type LlmConfigLayer,
  type ResolvedLlmConfig,
  resolveLlmConfigFromCtx,
} from './llm-config.js'
import { ollamaHealth } from './ollama-tool.js'

/** Default wall clock of one probe completion. */
export const LLM_PROBE_TIMEOUT_MS = 10_000
/** Thinking models emit `reasoning` before `content`; a short cap reports a false failure. */
export const LLM_PROBE_MAX_TOKENS = 2048
export const LLM_PROBE_PROMPT = 'Reply with the single word: pong.'

/** Result of one completion probe; never throws. */
export interface LlmProbeResult {
  ok: boolean
  status: number
  latencyMs: number
  contentChars: number
  reasoningChars: number
  reason?: string
}

/** Result of a candidate probe: the resolved endpoint (no secrets) and the completion verdict. */
export interface CandidateProbe {
  resolved?: Pick<ResolvedLlmConfig, 'provider' | 'model' | 'baseUrl'>
  reachable?: boolean
  result: LlmProbeResult
}

export interface LlmProbeOptions {
  timeoutMs?: number
  maxTokens?: number
  prompt?: string
  fetch?: typeof fetch
}

/** Where to list model ids and which path returns them. */
export interface ModelListTarget {
  label: string
  baseUrl: string
  path: string
  apiKey?: string
}

export function candidateLayer(candidate: CandidateSpec): LlmConfigLayer {
  return {
    ...(candidate.provider ? { provider: candidate.provider } : {}),
    ...(candidate.model ? { model: candidate.model } : {}),
    ...(candidate.baseUrl ? { baseUrl: candidate.baseUrl } : {}),
    ...(candidate.use ? { use: candidate.use } : {}),
  }
}

/** One-line probe error text with credentials and newlines removed. */
export function redactProbeText(text: string): string {
  let out = text.split(/\r?\n/, 1)[0] ?? ''
  for (const pattern of PROBE_REDACTIONS) out = out.replace(pattern, '***')
  return out.slice(0, 160)
}

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return redactProbeText(String(error))
  const cause = error.cause instanceof Error ? `: ${error.cause.message}` : ''
  return redactProbeText(`${error.message}${cause}`)
}

function failure(started: number, reason: string): LlmProbeResult {
  return {
    ok: false,
    status: 0,
    latencyMs: Date.now() - started,
    contentChars: 0,
    reasoningChars: 0,
    reason,
  }
}

function completionMessage(text: string): { content: string; reasoning: string } {
  try {
    const body = JSON.parse(text) as {
      choices?: Array<{ message?: { content?: unknown; reasoning?: unknown } }>
    }
    const message = body.choices?.[0]?.message
    return {
      content: typeof message?.content === 'string' ? message.content : '',
      reasoning: typeof message?.reasoning === 'string' ? message.reasoning : '',
    }
  } catch {
    return { content: '', reasoning: '' }
  }
}

/**
 * Send one short chat completion through the resolved backend and report its shape. The
 * result carries no request headers or credentials, so it is safe to print.
 */
export async function probeLlmConfig(
  ctx: ToolContext,
  layer: LlmConfigLayer,
  options: LlmProbeOptions = {},
): Promise<LlmProbeResult> {
  const started = Date.now()
  let resolved: ResolvedLlmConfig
  try {
    resolved = resolveLlmConfigFromCtx(ctx, { input: layer })
  } catch (error) {
    return failure(started, reasonOf(error))
  }
  const url = `${resolved.baseUrl.replace(/\/+$/, '')}${chatPathFor(resolved.provider)}`
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (resolved.apiKey) headers.authorization = `Bearer ${resolved.apiKey}`
  const fetchImpl = options.fetch ?? globalThis.fetch
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: resolved.model,
        messages: [{ role: 'user', content: options.prompt ?? LLM_PROBE_PROMPT }],
        max_tokens: options.maxTokens ?? LLM_PROBE_MAX_TOKENS,
        // A thinking model otherwise spends the whole budget on `reasoning`; the probe must
        // measure the same request the stage sends.
        ...(resolved.reasoningEffort !== undefined
          ? { reasoning_effort: resolved.reasoningEffort }
          : {}),
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? LLM_PROBE_TIMEOUT_MS),
    })
    const latencyMs = Date.now() - started
    const text = await res.text()
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        contentChars: 0,
        reasoningChars: 0,
        reason: `HTTP ${res.status}: ${redactProbeText(text)}`,
      }
    }
    const message = completionMessage(text)
    const content = message.content.trim()
    const reasoningChars = message.reasoning.trim().length
    if (content === '') {
      return {
        ok: false,
        status: res.status,
        latencyMs,
        contentChars: 0,
        reasoningChars,
        reason: reasoningChars > 0 ? 'content empty, reasoning only' : 'content empty',
      }
    }
    return {
      ok: true,
      status: res.status,
      latencyMs,
      contentChars: content.length,
      reasoningChars,
    }
  } catch (error) {
    return failure(started, reasonOf(error))
  }
}

/**
 * Probe one scored candidate. An ollama candidate is health-checked first, so an unreachable
 * server reports `reachable: false` with the health error instead of a generic fetch failure.
 */
export async function probeCandidate(
  ctx: ToolContext,
  candidate: CandidateSpec,
  options: LlmProbeOptions = {},
): Promise<CandidateProbe> {
  const layer = candidateLayer(candidate)
  let resolved: ResolvedLlmConfig
  try {
    resolved = resolveLlmConfigFromCtx(ctx, { input: layer })
  } catch (error) {
    return { result: failure(Date.now(), reasonOf(error)) }
  }
  const endpoint = {
    provider: resolved.provider,
    model: resolved.model,
    baseUrl: resolved.baseUrl,
  }
  if (resolved.provider === 'ollama') {
    const health = await ollamaHealth(resolved.baseUrl, {
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    })
    if (!health.ok) {
      return {
        resolved: endpoint,
        reachable: false,
        result: failure(Date.now(), health.error ?? 'server not reachable'),
      }
    }
  }
  const result = await probeLlmConfig(ctx, layer, options)
  return { resolved: endpoint, reachable: result.ok || result.status > 0, result }
}

/** Model ids of a list endpoint (`/api/models`, OpenRouter `/models`); throws on HTTP errors. */
export async function listModelIds(
  url: string,
  apiKey?: string,
  options: LlmProbeOptions = {},
): Promise<string[]> {
  const headers: Record<string, string> = {}
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  const fetchImpl = options.fetch ?? globalThis.fetch
  const res = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { data?: Array<{ id?: unknown }> }
  return (body.data ?? [])
    .map((model) => model.id)
    .filter((id): id is string => typeof id === 'string' && id !== '')
}

/**
 * Where to list model ids. The run does not necessarily use the local router: a vault ref
 * (`MT_LLM_USE=vault://openrouter-loop/...`) resolves `baseUrl` to OpenRouter directly, so list
 * from the same endpoint a probe resolves. Fall back to `MT_ROUTER_URL` only when the config
 * resolves no endpoint of its own (provider-default local router).
 */
export function modelListTarget(
  ctx: ToolContext,
  input: LlmConfigLayer,
  env: Record<string, string | undefined> = process.env,
): ModelListTarget {
  try {
    const resolved = resolveLlmConfigFromCtx(ctx, { input })
    const routerDefault =
      resolved.provider === 'router' &&
      (resolved.sources.baseUrl === 'default' ||
        resolved.sources.baseUrl === 'env' ||
        resolved.sources.baseUrl === 'ctx.routerUrl')
    if (!routerDefault) {
      return {
        label: resolved.provider,
        baseUrl: resolved.baseUrl,
        path: resolved.provider === 'openrouter' ? '/models' : '/api/models',
        ...(resolved.apiKey ? { apiKey: resolved.apiKey } : {}),
      }
    }
  } catch {
    // no vault ref / settings baseUrl — fall through to MT_ROUTER_URL
  }
  return {
    label: 'router',
    baseUrl: env.MT_ROUTER_URL ?? DEFAULT_ROUTER_URL,
    path: '/api/models',
  }
}
