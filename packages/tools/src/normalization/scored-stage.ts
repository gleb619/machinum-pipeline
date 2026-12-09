/**
 * Scored candidate fan-out (`MT_SCORED=1`).
 *
 * Runs the same prompt against N candidate backends in parallel, scores every reply with the
 * local heuristics (hard gates from the line linter + soft penalties), and returns the winner.
 * Completely inert when no stage is built: the chapter translator only wires this in for the
 * block path and only when `MT_SCORED`/`scored: true` asks for it.
 */
import { performance } from 'node:perf_hooks'
import { Cache, SqliteMetricsStore, defaultMetricsDbPath, metricsEnabled } from '@mt/core'
import type { MetricsEvent, ToolContext } from '@mt/core'
import { type CacheLike, type LlmClient, createLlmClient } from '../core/llm-client.js'
import { type LlmProvider, readCtx, resolveLlmConfigFromCtx } from '../core/llm-config.js'
import type { ChatCompletionInput, ChatCompletionOutput } from '../core/openrouter-tool.js'
import { lintLineParity } from '../verification/line-parity-linter.js'
import type { SchemaDocLlmCall } from './schema/llm.js'
import { SCORED_REPORT_FILE, appendScoredReport } from './scored-stage-report.js'
import { stripTerms } from './term-tagger.js'

export const SCORED_MAX_CANDIDATES = 3
export const SCORED_DEFAULT_MAX_CANDIDATES = 2
export const SCORED_DEFAULT_MIN_GAP = 0.05

/** One backend a stage may run in parallel with the others. */
export interface CandidateSpec {
  /** Stable id; part of the cache key and of the metric rows. */
  id: string
  /** Short label for logs; defaults to `provider/model`, else the id. */
  label?: string
  provider?: LlmProvider
  model?: string
  baseUrl?: string
  /** Vault ref (`vault://<entry>[/<model>]`), expanded by the normal config resolver. */
  use?: string
}

/** Parsed `MT_SCORED` (default off). */
export function scoredEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = (env.MT_SCORED ?? '').trim().toLowerCase()
  return raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes'
}

export interface ScoredBudget {
  maxCandidates: number
  minGap: number
  timeoutMs?: number
}

/** `MT_SCORED_MAX_CANDIDATES` (default 2, hard cap 3), `MT_SCORED_MIN_GAP`, `MT_SCORED_TIMEOUT_MS`. */
export function resolveScoredBudget(
  env: Record<string, string | undefined> = process.env,
): ScoredBudget {
  const rawMax = Number(env.MT_SCORED_MAX_CANDIDATES)
  const maxCandidates =
    Number.isFinite(rawMax) && rawMax >= 1
      ? Math.min(SCORED_MAX_CANDIDATES, Math.floor(rawMax))
      : SCORED_DEFAULT_MAX_CANDIDATES
  const rawGap = Number(env.MT_SCORED_MIN_GAP)
  const minGap = Number.isFinite(rawGap) && rawGap >= 0 ? rawGap : SCORED_DEFAULT_MIN_GAP
  const rawTimeout = Number(env.MT_SCORED_TIMEOUT_MS)
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.floor(rawTimeout) : undefined
  return { maxCandidates, minGap, ...(timeoutMs !== undefined ? { timeoutMs } : {}) }
}

export interface CandidateScore {
  score: number
  findings: string[]
}

export interface CandidateScoreInput {
  /** Source text (EN, with `<term>` tags still attached). */
  source?: string
}

export type CandidateScorer = (reply: string, input: CandidateScoreInput) => CandidateScore

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n))
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)]
}

/** Candidate lines of a block reply, in document order. Untagged replies fall back to non-empty lines. */
export function extractCandidateLines(reply: string): string[] {
  const tagged = [...reply.matchAll(/<translated[^>]*>([\s\S]*?)<\/translated>/g)].map((m) =>
    (m[1] ?? '').trim(),
  )
  if (tagged.length > 0) return tagged
  return reply
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/**
 * Default scorer: hard gates from the existing line linter (line count, Cyrillic share,
 * foreign script, bracket positions) plus soft penalties (parity warnings, repetition, length
 * ratio, Latin share). Pure and deterministic; the winner is a function of the replies only.
 */
export function scoreCandidateReply(
  reply: string,
  input: CandidateScoreInput = {},
): CandidateScore {
  const trimmed = reply.trim()
  if (trimmed === '') return { score: 0, findings: ['empty'] }

  const lines = extractCandidateLines(trimmed)
  const ru = lines.join('\n')
  const findings: string[] = []

  if (input.source !== undefined && input.source.trim() !== '') {
    const en = stripTerms(input.source).trim()
    const report = lintLineParity(en, ru, {
      cyrillicSeverity: 'error',
      untranslatedSeverity: 'warn',
    })
    if (report.issues.some((issue) => issue.code === 'foreign-script')) {
      return { score: 0, findings: ['foreign-script'] }
    }
    if (!report.ok) {
      return { score: 0, findings: unique(report.issues.map((issue) => issue.code)).slice(0, 3) }
    }
    if (report.warnings > 0) {
      findings.push(`warnings(${report.warnings})`)
    }
  }

  let score = 1

  const nonEmpty = lines.filter((line) => line !== '')
  const duplicateRatio = nonEmpty.length === 0 ? 0 : 1 - new Set(nonEmpty).size / nonEmpty.length
  if (duplicateRatio > 0) {
    score -= Math.min(0.3, duplicateRatio * 0.6)
    findings.push(`repetition(${round3(duplicateRatio)})`)
  }

  if (input.source !== undefined && input.source.trim() !== '') {
    const enLength = stripTerms(input.source).trim().length
    if (enLength > 0) {
      const ratio = ru.length / enLength
      if (ratio < 0.5) {
        score -= Math.min(0.4, (0.5 - ratio) * 0.8)
        findings.push(`length(${round3(ratio)})`)
      } else if (ratio > 2.5) {
        score -= Math.min(0.4, (ratio - 2.5) * 0.4)
        findings.push(`length(${round3(ratio)})`)
      }
    }
  }

  const words = ru.match(/\p{L}+/gu) ?? []
  if (words.length > 0) {
    const latin = words.filter((word) => /^[A-Za-z]+$/.test(word)).length
    const latinRatio = latin / words.length
    if (latinRatio > 0.2) {
      score -= Math.min(0.4, (latinRatio - 0.2) * 2)
      findings.push(`latin(${round3(latinRatio)})`)
    }
  }

  return { score: round3(clamp01(score)), findings }
}

export interface ScoredMetricRow {
  stage: string
  candidateId: string
  outcome: 'ok' | 'error'
  startedAt: string
  durationMs: number
  tokens?: number
  score?: number
  error?: string
}

/** Test/pipeline hook for candidate metrics; the default writes `metrics_events` rows. */
export interface ScoredMetricSink {
  record(rows: readonly ScoredMetricRow[], ctx: ToolContext, exchangeId: string): void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Default sink: one `metrics_events` row per candidate, best-effort (never fails the run). */
export const defaultScoredMetricSink: ScoredMetricSink = {
  record(rows, ctx, exchangeId) {
    if (rows.length === 0) return
    const { env, projectRoot } = readCtx(ctx)
    if (!metricsEnabled(env)) return
    const dbPath = env.MT_METRICS_DB ?? defaultMetricsDbPath(projectRoot)
    try {
      const store = SqliteMetricsStore.open(dbPath)
      try {
        const events: MetricsEvent[] = rows.map((row) => ({
          runId: ctx.run.runId,
          pipelineId: ctx.run.pipelineId,
          stepType: 'tool',
          stepName: `scored:${row.stage}:${row.candidateId}`,
          toolName: `scored:${row.stage}`,
          exchangeId,
          startedAt: row.startedAt,
          durationMs: row.durationMs,
          outcome: row.outcome,
          candidateId: row.candidateId,
          ...(row.error !== undefined ? { errorMessage: row.error } : {}),
          ...(row.tokens !== undefined ? { tokens: row.tokens } : {}),
          ...(row.score !== undefined ? { score: row.score } : {}),
        }))
        store.recordEvents(events)
      } finally {
        store.close()
      }
    } catch (error) {
      ctx.run.logger.warn(`[scored] metrics write failed (ignored): ${errorMessage(error)}`)
    }
  },
}

export interface ScoredCandidateResult {
  candidate: CandidateSpec
  label: string
  outcome: 'ok' | 'error'
  content: string
  score: number
  findings: string[]
  tokens: number
  completionTokens: number
  latencyMs: number
  cached: boolean
  startedAt: string
  finishReason?: string
  error?: string
}

export interface ScoredResult {
  content: string
  winner: CandidateSpec
  winnerLabel: string
  score: number
  of: number
  gapTooSmall: boolean
  results: ScoredCandidateResult[]
  /** Real requests issued (cache hits excluded), for request accounting. */
  requests: number
}

export interface ScoredAskInfo {
  source?: string
  chapter?: number
  exchangeId?: string
  maxTokens?: number
  temperature?: number
}

export interface ScoredLlmStageOptions {
  stage: string
  candidates: readonly CandidateSpec[]
  /** Build one backend per candidate. The base call may be returned unchanged for id-only specs. */
  buildCall: (candidate: CandidateSpec, ctx: ToolContext) => SchemaDocLlmCall
  score?: CandidateScorer
  maxCandidates?: number
  minGap?: number
  timeoutMs?: number
  /** Force cache on/off. Default: `llm.cache` / `MT_LLM_CACHE`. */
  cacheEnabled?: boolean
  /** Cache backend (tests); default `.mt/cache` under the project root. */
  cache?: CacheLike
  metricsSink?: ScoredMetricSink
  /**
   * Preference report path (T259). Default `.mt/scored-candidates.jsonl` under the project root;
   * `false` disables the write.
   */
  reportPath?: string | false
}

export interface ScoredLlmStage {
  readonly stage: string
  readonly candidates: readonly CandidateSpec[]
  /** Winner reply, or `undefined` when every candidate failed (caller falls back). */
  ask(
    system: string,
    user: string,
    ctx: ToolContext,
    info?: ScoredAskInfo,
  ): Promise<ScoredResult | undefined>
}

/** Short label used by the `[scored]` log line and error rows. */
export function candidateLabel(candidate: CandidateSpec): string {
  if (candidate.label) return candidate.label
  const parts = [candidate.provider, candidate.model].filter(
    (part): part is string => typeof part === 'string' && part !== '',
  )
  return parts.length > 0 ? parts.join('/') : candidate.id
}

/** `llm.cache` setting / `MT_LLM_CACHE` env, default off. */
function llmCacheEnabled(ctx: ToolContext): boolean {
  const { settings, env } = readCtx(ctx)
  const raw = env.MT_LLM_CACHE ?? settings['llm.cache']
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase()
    if (value === '1' || value === 'true' || value === 'on' || value === 'yes') return true
    if (value === '0' || value === 'false' || value === 'off' || value === 'no') return false
  }
  return false
}

function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  label: string,
): Promise<T> {
  if (timeoutMs === undefined || timeoutMs <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`scored candidate ${label} timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    timer.unref?.()
  })
  return Promise.race([promise, deadline]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function schemaCallFromClient(
  client: LlmClient,
  model: string,
  reasoningEffort?: string,
): SchemaDocLlmCall {
  return async (input: ChatCompletionInput): Promise<ChatCompletionOutput> => {
    const messages = input.systemPrompt
      ? [{ role: 'system' as const, content: input.systemPrompt }, ...input.messages]
      : input.messages
    const response = await client.chatCompletion({
      messages,
      model: input.model ?? model,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      ...(input.responseFormat !== undefined ? { responseFormat: input.responseFormat } : {}),
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    })
    return {
      content: response.content,
      model: response.model,
      tokens: response.usage.totalTokens,
      promptTokens: response.usage.promptTokens,
      completionTokens: response.usage.completionTokens,
      ...(response.finishReason !== undefined ? { finishReason: response.finishReason } : {}),
    }
  }
}

/**
 * Build one candidate call. A spec without its own provider/model/baseUrl/use reuses the base
 * call (the picked process backend, e.g. the offline mock); with any of them the normal resolver
 * builds a dedicated client so `use`/vault refs, provider, model and baseUrl all apply.
 */
export function buildScoredCandidateCall(
  candidate: CandidateSpec,
  baseCall: SchemaDocLlmCall,
  ctx: ToolContext,
  timeoutMs?: number,
): SchemaDocLlmCall {
  const explicit =
    candidate.provider !== undefined ||
    candidate.model !== undefined ||
    candidate.baseUrl !== undefined ||
    candidate.use !== undefined
  if (!explicit) return baseCall

  const cfg = resolveLlmConfigFromCtx(ctx, {
    input: {
      ...(candidate.provider !== undefined ? { provider: candidate.provider } : {}),
      ...(candidate.model !== undefined ? { model: candidate.model } : {}),
      ...(candidate.baseUrl !== undefined ? { baseUrl: candidate.baseUrl } : {}),
      ...(candidate.use !== undefined ? { use: candidate.use } : {}),
    },
  })
  if (timeoutMs !== undefined && timeoutMs > 0) cfg.timeoutMs = timeoutMs
  // The scored stage owns response caching (keyed by candidate id); the inner client cache
  // would key only on provider/model/prompt and could serve A's reply to B.
  cfg.cache = false
  return schemaCallFromClient(createLlmClient(cfg, ctx), cfg.model, cfg.reasoningEffort)
}

interface CachedReply {
  content: string
  model: string
  tokens: number
  promptTokens: number
  completionTokens: number
  finishReason?: string
}

function cacheableReply(output: ChatCompletionOutput): output is CachedReply {
  return output.content.trim() !== '' && output.finishReason !== 'length'
}

export function createScoredLlmStage(options: ScoredLlmStageOptions): ScoredLlmStage {
  const scorer = options.score ?? scoreCandidateReply
  const maxCandidates = Math.min(
    SCORED_MAX_CANDIDATES,
    Math.max(1, Math.floor(options.maxCandidates ?? SCORED_DEFAULT_MAX_CANDIDATES)),
  )
  const minGap = options.minGap ?? SCORED_DEFAULT_MIN_GAP
  let reportWarned = false

  return {
    stage: options.stage,
    candidates: options.candidates,
    async ask(system, user, ctx, info = {}) {
      const candidates = options.candidates.slice(0, maxCandidates)
      // One candidate is not a fan-out: stay on the caller's normal single-call path.
      if (candidates.length < 2) return undefined

      const cacheEnabled = options.cacheEnabled ?? llmCacheEnabled(ctx)
      const cache = cacheEnabled
        ? (options.cache ?? new Cache(`${readCtx(ctx).projectRoot}/.mt`))
        : undefined
      const metrics = options.metricsSink ?? defaultScoredMetricSink
      const timeoutMs = options.timeoutMs
      const maxTokens = info.maxTokens
      const temperature = info.temperature ?? 0.2

      type AttemptResult = ScoredCandidateResult & { index: number }
      const attempts = await Promise.allSettled<AttemptResult>(
        candidates.map(async (candidate, index): Promise<AttemptResult> => {
          const label = candidateLabel(candidate)
          const startedAt = new Date()
          const started = performance.now()
          try {
            const call = options.buildCall(candidate, ctx)
            const input: ChatCompletionInput = {
              systemPrompt: system,
              messages: [{ role: 'user', content: user }],
              temperature,
              ...(maxTokens !== undefined ? { maxTokens } : {}),
            }
            let cached = false
            let output: ChatCompletionOutput
            if (cache) {
              const keyOptions = {
                toolName: `scored:${options.stage}:${candidate.id}`,
                version: '1',
                input: {
                  model: candidate.model ?? null,
                  system,
                  user,
                  maxTokens: maxTokens ?? null,
                },
              }
              const key = cache.computeKey(keyOptions)
              const hit = await cache.get<CachedReply>(key)
              if (hit) {
                cached = true
                output = hit
              } else {
                output = await withDeadline(call(input, ctx), timeoutMs, label)
                if (cacheableReply(output)) await cache.set(key, keyOptions, output)
              }
            } else {
              output = await withDeadline(call(input, ctx), timeoutMs, label)
            }
            const latencyMs = Math.max(0, Math.round(performance.now() - started))
            const scored = scorer(output.content, { source: info.source })
            return {
              candidate,
              index,
              label,
              outcome: 'ok',
              content: output.content,
              score: scored.score,
              findings: scored.findings,
              tokens: output.tokens,
              completionTokens: output.completionTokens,
              latencyMs,
              cached,
              startedAt: startedAt.toISOString(),
              ...(output.finishReason !== undefined ? { finishReason: output.finishReason } : {}),
            } satisfies ScoredCandidateResult & { index: number }
          } catch (error) {
            return {
              candidate,
              index,
              label,
              outcome: 'error',
              content: '',
              score: 0,
              findings: ['error'],
              tokens: 0,
              completionTokens: 0,
              latencyMs: Math.max(0, Math.round(performance.now() - started)),
              cached: false,
              startedAt: startedAt.toISOString(),
              error: errorMessage(error),
            } satisfies ScoredCandidateResult & { index: number }
          }
        }),
      )

      // Every attempt catches its own error, so a rejection here is a programming fault; keep
      // the fan-out fail-safe rather than inventing a new failure mode.
      const results = attempts
        .filter(
          (attempt): attempt is PromiseFulfilledResult<AttemptResult> =>
            attempt.status === 'fulfilled',
        )
        .map((attempt) => attempt.value)
        .sort((a, b) => a.index - b.index)

      metrics.record(
        results.map((result) => ({
          stage: options.stage,
          candidateId: result.candidate.id,
          outcome: result.outcome,
          startedAt: result.startedAt,
          durationMs: result.latencyMs,
          ...(result.outcome === 'ok' ? { tokens: result.tokens, score: result.score } : {}),
          ...(result.error !== undefined ? { error: result.error } : {}),
        })),
        ctx,
        info.exchangeId ?? ctx.step?.stepId ?? '',
      )

      const ok = results.filter((result) => result.outcome === 'ok')
      if (ok.length === 0) {
        const rejected = results.map((result) => `${result.label}:error`).join(',')
        ctx.run.logger.warn(
          `[scored] stage=${options.stage} chapter=${info.chapter ?? '-'} winner=none of=${results.length} rejected=${rejected || '-'}`,
        )
        return undefined
      }

      const ranked = [...ok].sort((a, b) => b.score - a.score || a.index - b.index)
      const top = ranked[0] as ScoredCandidateResult & { index: number }
      const second = ranked[1]
      const gapTooSmall = second !== undefined && top.score - second.score < minGap
      // Below the gap a winner is a coin flip: keep the first candidate in spec order.
      const winner = gapTooSmall ? (ok[0] as ScoredCandidateResult & { index: number }) : top

      const rejected = results
        .filter((result) => result !== winner)
        .map((result) =>
          result.outcome === 'error'
            ? `${result.label}:error`
            : `${result.label}:${result.findings[0] ?? 'lower-score'}`,
        )
        .join(',')
      ctx.run.logger.info(
        `[scored] stage=${options.stage} chapter=${info.chapter ?? '-'} winner=${winner.label} score=${winner.score.toFixed(2)} of=${results.length} rejected=${rejected || '-'}`,
      )

      const reportPath =
        options.reportPath === false
          ? undefined
          : (options.reportPath ?? `${readCtx(ctx).projectRoot}/${SCORED_REPORT_FILE}`)
      if (reportPath !== undefined) {
        try {
          appendScoredReport(reportPath, {
            stage: options.stage,
            ...(info.chapter !== undefined ? { chapter: info.chapter } : {}),
            system,
            user,
            results,
            winnerId: winner.candidate.id,
            scoreGap: second === undefined ? 0 : Math.max(0, round3(top.score - second.score)),
          })
        } catch (error) {
          if (!reportWarned) {
            reportWarned = true
            ctx.run.logger.warn(`[scored] report write failed (ignored): ${errorMessage(error)}`)
          }
        }
      }

      const requests = results.filter((result) => !result.cached).length
      return {
        content: winner.content,
        winner: winner.candidate,
        winnerLabel: winner.label,
        score: winner.score,
        of: results.length,
        gapTooSmall,
        results: results.map(({ index: _index, ...result }) => result),
        requests,
      }
    },
  }
}
