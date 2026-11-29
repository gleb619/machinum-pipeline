import { resolve } from 'node:path'
import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  tool,
  useCase,
  variableArg,
  wait,
  withItem,
} from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'

import { atomicWriteFile, ensureParentDir } from '../core/fs-write.js'
import { isRetryableStatus } from '../core/http-retry.js'
import { chunkText, dedupeIssues, mapMatchToIssue } from '../core/languagetool-chunker.js'
import {
  type CheckOptions,
  type LanguageToolCheckResponse,
  LanguageToolClient,
  LanguageToolError,
  type LanguageToolLevel,
  type LanguageToolSoftware,
  type NormalizedIssue,
  resolveLanguageToolConfig,
} from '../core/languagetool.js'
import { readCtx } from '../core/llm-config.js'
import type { CtxView } from '../core/llm-config.js'
import { runToolStages } from './stage-chain.js'

/**
 * `languagetool-check` — grammar/style report for a document (or a batch of documents).
 * The text is chunked, every chunk goes to `POST /v2/check`, and matches are mapped back
 * to global offsets. Report-only: the input text is never modified.
 */

/** Variable carrying the normalized issue list. */
export const VAR_LT_ISSUES = 'languagetoolIssues'

export interface LanguageToolCheckerInfo {
  baseUrl: string
  language: string
  level: LanguageToolLevel
  maxChars: number
  overlap: number
  software?: LanguageToolSoftware
}

export interface LanguageToolReport {
  source: 'languagetool'
  checker: LanguageToolCheckerInfo
  summary: {
    chunks: number
    issues: number
    durationMs: number
    byCategory: Record<string, number>
  }
  issues: NormalizedIssue[]
}

export interface LanguageToolCheckOptions {
  baseUrl?: string
  language?: string
  level?: LanguageToolLevel
  maxChars?: number
  overlap?: number
  timeoutMs?: number
  concurrency?: number
  disabledRules?: string[]
  disabledCategories?: string[]
  /** Write the report JSON here (relative to the project root, atomic). */
  reportPath?: string
  /** Client injection for tests. */
  client?: LanguageToolClient
  fetch?: typeof fetch
  /** Delay injection for tests. */
  sleep?: (ms: number) => Promise<void>
  maxAttempts?: number
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value !== null && typeof value === 'object') {
    const text = (value as { text?: unknown }).text
    if (typeof text === 'string') return text
  }
  return ''
}

function documentTexts(env: Exchange<unknown>): string[] {
  if (env.items !== undefined && env.items.length > 0) return env.items.map(textOf)
  return [textOf(itemOf(env))]
}

async function mapWithConcurrency<T, U>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<U>,
): Promise<U[]> {
  const results = new Array<U>(items.length)
  let next = 0
  const workers = Array.from(
    { length: Math.min(Math.max(1, Math.floor(limit)), items.length) },
    async () => {
      while (next < items.length) {
        const index = next
        next += 1
        const item = items[index]
        if (item === undefined) continue
        results[index] = await fn(item, index)
      }
    },
  )
  await Promise.all(workers)
  return results
}

function isRetryableError(error: unknown): boolean {
  if (!(error instanceof LanguageToolError)) return true
  return error.status === undefined || isRetryableStatus(error.status)
}

async function checkWithRetry(
  client: LanguageToolClient,
  text: string,
  options: CheckOptions,
  attempts: number,
  sleep: (ms: number) => Promise<void>,
): Promise<LanguageToolCheckResponse> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await client.checkText(text, options)
    } catch (error) {
      lastError = error
      if (!isRetryableError(error) || attempt === attempts - 1) throw error
      await sleep(1000 * 2 ** attempt + Math.floor(Math.random() * 250))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function countByCategory(issues: NormalizedIssue[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const issue of issues) {
    counts[issue.category] = (counts[issue.category] ?? 0) + 1
  }
  return counts
}

// ---------------------------------------------------------------------------
// Check stages (T227): chunk, call /v2/check per chunk, assemble, write. Every
// network call sits behind an error boundary, so a failing chunk keeps its
// attribution instead of surfacing as an unlocated rejection.
// ---------------------------------------------------------------------------

type Chunk = ReturnType<typeof chunkText>[number]

/** Resolved check parameters: tool options overridden by project/env config. */
interface LtParams {
  baseUrl: string
  language: string
  level: LanguageToolLevel
  maxChars: number
  overlap: number
  concurrency: number
  attempts: number
  reportPath?: string
  client: LanguageToolClient
  checkOptions: CheckOptions
  sleep: (ms: number) => Promise<void>
}

interface LtSeed {
  env: Exchange<unknown>
  view: CtxView
  params: LtParams
  /** Start of the whole check; reported as the summary duration. */
  startedAt: number
}

interface LtChunks extends LtSeed {
  batch: boolean
  tasks: Array<{ textIndex: number; chunk: Chunk }>
}

interface LtChecked extends LtChunks {
  checked: Array<{ issues: NormalizedIssue[]; software?: LanguageToolSoftware }>
}

interface LtAssembled extends LtChecked {
  issues: NormalizedIssue[]
  report: LanguageToolReport
}

interface LtOutcome {
  report: LanguageToolReport
  issues: NormalizedIssue[]
}

const chunkStage = defineStage('chunk', (seed: LtSeed): LtChunks => {
  const texts = documentTexts(seed.env)
  const perTextChunks = texts.map((text) =>
    chunkText(text, { maxChars: seed.params.maxChars, overlap: seed.params.overlap }),
  )
  return {
    ...seed,
    batch: texts.length > 1,
    tasks: perTextChunks.flatMap((chunks, textIndex) =>
      chunks.map((chunk) => ({ textIndex, chunk })),
    ),
  }
})

const ltCheckStage = defineStage('check', async (run: LtChunks): Promise<LtChecked> => {
  const { client, checkOptions, attempts, concurrency, sleep } = run.params
  const checked = await mapWithConcurrency(run.tasks, concurrency, async (task) => {
    const response = await checkWithRetry(client, task.chunk.text, checkOptions, attempts, sleep)
    const issues = response.matches.map((match) =>
      mapMatchToIssue(match, task.chunk, run.batch ? task.textIndex : undefined),
    )
    return { issues, software: response.software }
  })
  return { ...run, checked }
})

const ltAssembleStage = defineStage('assemble', (run: LtChecked): LtAssembled => {
  const issues = dedupeIssues(run.checked.flatMap((entry) => entry.issues))
  const software = run.checked.find((entry) => entry.software !== undefined)?.software
  const report: LanguageToolReport = {
    source: 'languagetool',
    checker: {
      baseUrl: run.params.baseUrl,
      language: run.params.language,
      level: run.params.level,
      maxChars: run.params.maxChars,
      overlap: run.params.overlap,
      ...(software !== undefined ? { software } : {}),
    },
    summary: {
      chunks: run.tasks.length,
      issues: issues.length,
      durationMs: Date.now() - run.startedAt,
      byCategory: countByCategory(issues),
    },
    issues,
  }
  return { ...run, issues, report }
})

const ltWriteStage = defineStage('write', async (run: LtAssembled): Promise<LtAssembled> => {
  const reportPath = run.params.reportPath
  if (reportPath !== undefined) {
    const target = resolve(run.view.projectRoot, reportPath)
    await ensureParentDir(target)
    await atomicWriteFile(target, `${JSON.stringify(run.report, null, 2)}\n`)
    run.view.logger?.info('languagetool-check: report written', { path: target })
  }
  return run
})

const ltOutcomeStage = defineStage(
  'report',
  (run: LtAssembled): LtOutcome => ({ report: run.report, issues: run.issues }),
)

export function languagetoolCheckTool(
  options: LanguageToolCheckOptions = {},
): Tool<unknown, LanguageToolReport> {
  return defineTool<unknown, LanguageToolReport>({
    name: 'languagetool-check',
    version: '1.0.0',
    description:
      'Checks text with a self-hosted LanguageTool server: chunks the document, calls ' +
      'POST /v2/check per chunk (form-urlencoded), normalizes and dedupes matches into ' +
      'issues with global offsets, and returns a JSON report. Report-only — the input text ' +
      'is never modified. Optional reportPath writes the report atomically.',
    annotations: [
      tool('TL281', {
        name: 'languagetool-check',
        description: 'Grammar/style report from the local LanguageTool server with global offsets.',
        refs: ['UC057'],
      }),
      useCase('UC057'),
      category(['validator']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'text (or `{ text }` / batch items) to grammar-check',
      }),
      variableArg({
        name: VAR_LT_ISSUES,
        type: 'array',
        direction: 'out',
        description: 'normalized grammar/style issues with global offsets',
      }),
    ],
    async invoke(env: Exchange<unknown>, ctx: ToolContext): Promise<Exchange<LanguageToolReport>> {
      const view = readCtx(ctx)
      const config = resolveLanguageToolConfig(view.env, env, ctx)

      const baseUrl = options.baseUrl ?? config.baseUrl
      const language = options.language ?? config.language
      const level = options.level ?? config.level
      const timeoutMs = Math.floor(options.timeoutMs ?? config.timeoutMs)
      const params: LtParams = {
        baseUrl,
        language,
        level,
        maxChars: Math.floor(options.maxChars ?? config.maxChars),
        overlap: Math.floor(options.overlap ?? config.chunkOverlap),
        concurrency: Math.max(1, Math.floor(options.concurrency ?? config.concurrency)),
        attempts: Math.max(1, options.maxAttempts ?? 3),
        ...(options.reportPath !== undefined ? { reportPath: options.reportPath } : {}),
        client: options.client ?? new LanguageToolClient(baseUrl, timeoutMs, options.fetch),
        checkOptions: {
          language,
          level,
          disabledRules: options.disabledRules ?? config.disabledRules,
          disabledCategories: options.disabledCategories ?? config.disabledCategories,
        },
        sleep: options.sleep ?? wait,
      }

      const outcome = await runToolStages<LtSeed, LtOutcome>(
        { ctx, toolName: 'languagetool-check', exchangeId: env.id },
        'languagetool-check',
        { env, view, params, startedAt: Date.now() },
        chunkStage,
        ltCheckStage,
        ltAssembleStage,
        ltWriteStage,
        ltOutcomeStage,
      )

      view.logger?.info('languagetool-check: checked', {
        chunks: outcome.report.summary.chunks,
        issues: outcome.report.summary.issues,
      })
      return setVariable(withItem(env, outcome.report), VAR_LT_ISSUES, outcome.issues)
    },
  })
}

/** Default check tool. */
export const languagetoolCheck = languagetoolCheckTool()
