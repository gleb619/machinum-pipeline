import { resolve } from 'node:path'
import {
  category,
  defineTool,
  itemArg,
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
  return [textOf(env.item)]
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
      const maxChars = Math.floor(options.maxChars ?? config.maxChars)
      const overlap = Math.floor(options.overlap ?? config.chunkOverlap)
      const timeoutMs = Math.floor(options.timeoutMs ?? config.timeoutMs)
      const concurrency = Math.max(1, Math.floor(options.concurrency ?? config.concurrency))
      const disabledRules = options.disabledRules ?? config.disabledRules
      const disabledCategories = options.disabledCategories ?? config.disabledCategories
      const attempts = Math.max(1, options.maxAttempts ?? 3)
      const sleep = options.sleep ?? wait

      const client = options.client ?? new LanguageToolClient(baseUrl, timeoutMs, options.fetch)
      const checkOptions: CheckOptions = {
        language,
        level,
        disabledRules,
        disabledCategories,
      }

      const startedAt = Date.now()
      const texts = documentTexts(env)
      const batch = texts.length > 1
      const perTextChunks = texts.map((text) => chunkText(text, { maxChars, overlap }))
      const tasks = perTextChunks.flatMap((chunks, textIndex) =>
        chunks.map((chunk) => ({ textIndex, chunk })),
      )
      const checked = await mapWithConcurrency(tasks, concurrency, async (task) => {
        const response = await checkWithRetry(
          client,
          task.chunk.text,
          checkOptions,
          attempts,
          sleep,
        )
        const issues = response.matches.map((match) =>
          mapMatchToIssue(match, task.chunk, batch ? task.textIndex : undefined),
        )
        return { issues, software: response.software }
      })

      const issues = dedupeIssues(checked.flatMap((entry) => entry.issues))
      const software = checked.find((entry) => entry.software !== undefined)?.software
      const report: LanguageToolReport = {
        source: 'languagetool',
        checker: {
          baseUrl,
          language,
          level,
          maxChars,
          overlap,
          ...(software !== undefined ? { software } : {}),
        },
        summary: {
          chunks: tasks.length,
          issues: issues.length,
          durationMs: Date.now() - startedAt,
          byCategory: countByCategory(issues),
        },
        issues,
      }

      if (options.reportPath !== undefined) {
        const target = resolve(view.projectRoot, options.reportPath)
        await ensureParentDir(target)
        await atomicWriteFile(target, `${JSON.stringify(report, null, 2)}\n`)
        view.logger?.info('languagetool-check: report written', { path: target })
      }

      view.logger?.info('languagetool-check: checked', {
        chunks: report.summary.chunks,
        issues: report.summary.issues,
      })
      return setVariable(withItem(env, report), VAR_LT_ISSUES, issues)
    },
  })
}

/** Default check tool. */
export const languagetoolCheck = languagetoolCheckTool()
