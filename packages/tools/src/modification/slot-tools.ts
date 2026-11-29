import { category, defineTool, emitEvent, itemArg, itemOf, metaArg, tool, withMeta } from '@mt/core'
import type { AroundInterceptor, Tool, ToolContext } from '@mt/core'

/** Longest commit message {@link gitMessageCreator} produces (a git subject line). */
export const COMMIT_MESSAGE_MAX_LENGTH = 100

const SUMMARY_FIELDS = ['title', 'summary', 'heading', 'name', 'id'] as const

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Deterministic one-line summary of an exchange item — no LLM, no clock, no randomness.
 *
 * Strings collapse to their first line of whitespace-normalized text, arrays count their
 * entries, and objects use the first of `title`/`summary`/`heading`/`name`/`id` that holds a
 * non-empty string. Anything else degrades to a short noun instead of an unstable JSON dump.
 */
export function summarizeItem(item: unknown): string {
  if (typeof item === 'string') return oneLine(item) || 'item'
  if (Array.isArray(item)) return `${item.length} items`
  if (typeof item === 'object' && item !== null) {
    const record = item as Record<string, unknown>
    for (const field of SUMMARY_FIELDS) {
      const value = record[field]
      if (typeof value === 'string') {
        const text = oneLine(value)
        if (text !== '') return text
      }
    }
    return 'object'
  }
  if (item === undefined || item === null) return 'item'
  return oneLine(String(item)) || 'item'
}

/** `mt(<pipelineId>): <summary>`, one line, never longer than {@link COMMIT_MESSAGE_MAX_LENGTH}. */
export function buildCommitMessage(pipelineId: string, item: unknown): string {
  const raw = `mt(${pipelineId}): ${summarizeItem(item)}`
  if (raw.length <= COMMIT_MESSAGE_MAX_LENGTH) return raw
  return `${raw.slice(0, COMMIT_MESSAGE_MAX_LENGTH - 1)}…`
}

/**
 * Creates a `git-message-creator` tool (TL282). Sets `meta.commitMessage` on every envelope
 * to `mt(<pipelineId>): <short summary of item>` — deterministic, single line, at most
 * {@link COMMIT_MESSAGE_MAX_LENGTH} characters — and passes the envelope through unchanged
 * otherwise. The in-place `git://` target reads this message from the last written envelope.
 */
export function createGitMessageCreator(): Tool<unknown, unknown> {
  return defineTool<unknown, unknown>({
    name: 'git-message-creator',
    version: '1.0.0',
    description:
      'Sets `meta.commitMessage` to `mt(<pipelineId>): <short item summary>` (deterministic, single line, <=100 chars). Passes the envelope through unchanged otherwise.',
    args: [
      itemArg({
        required: false,
        description: 'item summarized into the commit message (string, array or object)',
      }),
      metaArg({
        name: 'commitMessage',
        type: 'string',
        description: 'written: `mt(<pipelineId>): <summary>`, at most 100 chars',
      }),
    ],
    annotations: [
      tool('TL282', {
        name: 'git-message-creator',
        description: 'Derives a deterministic one-line commit subject from each envelope.',
        refs: [],
      }),
      category(['git']),
    ],
    async invoke(env, ctx) {
      return withMeta(env, { commitMessage: buildCommitMessage(ctx.run.pipelineId, itemOf(env)) })
    },
  })
}

/**
 * `around` interceptor: times the wrapped tool invocation and writes the elapsed whole
 * milliseconds to `meta.commitTimingMs` on the output envelope.
 *
 * Transparent: the input/output envelopes are otherwise untouched, and an error from the
 * wrapped invoke propagates unchanged (a failed invoke has no envelope to annotate).
 */
export const commitTiming: AroundInterceptor = async (ex, _ctx, next) => {
  const started = performance.now()
  const output = await next(ex)
  const elapsedMs = Math.max(0, Math.round(performance.now() - started))
  return withMeta(output, { commitTimingMs: elapsedMs })
}

/** One `metrics` bus event: the outcome and running totals of a tool invocation. */
export interface MetricsAroundPayload {
  readonly runId: string
  readonly pipelineId: string
  readonly stepId: string
  readonly stepName: string
  readonly outcome: 'ok' | 'error'
  /** Duration of this invocation. */
  readonly durationMs: number
  /** Invocations measured so far in this run + pipeline (including this one). */
  readonly count: number
  /** Summed duration of those invocations. */
  readonly totalDurationMs: number
  readonly errorMessage?: string
}

export interface MetricsAroundOptions {
  /** Bus channel to publish on; default `'metrics'`. */
  channel?: string
}

function elapsedSince(started: number): number {
  return Math.max(0, Math.round(performance.now() - started))
}

/**
 * Creates a `metrics` `around` interceptor: times every tool invocation and publishes one
 * `metrics` bus event (`emitEvent(channel, payload)`) carrying the outcome, this invocation's
 * duration and the running count/total for the enclosing run + pipeline.
 *
 * It only publishes — persistence stays with the engine's {@link MetricsRecorder}, so no
 * second store appears. The interceptor is transparent: output passes through and errors
 * propagate after being counted.
 */
export function createMetricsAround(options: MetricsAroundOptions = {}): AroundInterceptor {
  const channel = options.channel ?? 'metrics'
  const tallies = new Map<string, { count: number; totalDurationMs: number }>()

  const record = (
    ctx: ToolContext,
    outcome: 'ok' | 'error',
    durationMs: number,
    error?: unknown,
  ): void => {
    const key = `${ctx.run.runId}:${ctx.run.pipelineId}`
    const tally = tallies.get(key) ?? { count: 0, totalDurationMs: 0 }
    tally.count += 1
    tally.totalDurationMs += durationMs
    tallies.set(key, tally)

    const payload: MetricsAroundPayload = {
      runId: ctx.run.runId,
      pipelineId: ctx.run.pipelineId,
      stepId: ctx.step.stepId,
      stepName: ctx.step.name,
      outcome,
      durationMs,
      count: tally.count,
      totalDurationMs: tally.totalDurationMs,
      ...(error === undefined
        ? {}
        : { errorMessage: error instanceof Error ? error.message : String(error) }),
    }
    emitEvent(channel, payload)
  }

  return async (ex, ctx, next) => {
    const started = performance.now()
    try {
      const output = await next(ex)
      record(ctx, 'ok', elapsedSince(started))
      return output
    } catch (error) {
      record(ctx, 'error', elapsedSince(started), error)
      throw error
    }
  }
}

/** Default `git-message-creator` tool. */
export const gitMessageCreator = createGitMessageCreator()

/** Default `metrics` interceptor: publishes a `metrics` bus event per tool invocation. */
export const metricsAround: AroundInterceptor = createMetricsAround()
