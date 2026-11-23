import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { annotate, category, defineTool, tool, withItem } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { LlmError } from '../core/llm-errors.js'
import { resolveProcessLlm } from '../core/llm-install.js'
import type { SchemaDocLlmCall } from '../normalization/schema/llm.js'
import { buildTranslationPrompt } from '../normalization/translation-prompt.js'
import { parseTranslationReply } from '../normalization/translation-reply.js'
import { TITLE_RULES, loadGlossaryOrEmpty } from '../normalization/translation-stage.js'
import { LineParityError, lintLineParity } from '../verification/line-parity-linter.js'

export interface BatchTitleTranslatorOptions {
  /**
   * Backend for the batch request. Precedence: this option > process-level installed
   * provider / picked backend (`resolveProcessLlm().schemaCall`) > error at invoke.
   */
  call?: SchemaDocLlmCall
  /** Directory with `glossary.json`. */
  chaptersDir: string
  /** Output budget of the single batch request. Default 2048. */
  maxTokens?: number
  /** Reuse RU titles of an earlier stage from `chaptersDir/titlesFile`. Default `true`. */
  reuseTitles?: boolean
  /** Titles file name. Default `titles.json`. */
  titlesFile?: string
}

/**
 * Titles written by an earlier stage (`{ "<n>": { en, ru } }`), keyed by the trimmed EN heading.
 * A missing file is not an error; an unreadable or malformed one logs one warn and yields `{}`.
 */
function loadReusedTitles(path: string, ctx: ToolContext): Map<string, string> {
  let text: string
  try {
    text = readFileSync(path, 'utf-8')
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return new Map()
    ctx.run.logger.warn(
      `[titles] cannot read ${path}: ${err instanceof Error ? err.message : String(err)}; translating every title`,
    )
    return new Map()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    ctx.run.logger.warn(`[titles] ${path} is not valid JSON; translating every title`)
    return new Map()
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    ctx.run.logger.warn(`[titles] ${path} is not a title map; translating every title`)
    return new Map()
  }
  const titles = new Map<string, string>()
  for (const entry of Object.values(parsed as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue
    const { en, ru } = entry as { en?: unknown; ru?: unknown }
    if (typeof en !== 'string' || typeof ru !== 'string') continue
    const key = en.trim()
    const value = ru.trim()
    if (key === '' || value === '') continue
    titles.set(key, value)
  }
  return titles
}

interface TitleInput {
  text: string
  targetLang: string
  sourceLang?: string
}

/**
 * Translates the whole title batch of a `batch://?size=5` subflow in ONE `xml` request instead
 * of one request per chapter (~21 title calls per book otherwise). The prompt keeps the title
 * rules and glossary of `createGlossaryTitleTranslator`; every title is parity-checked on its
 * own and a bad batch throws a retryable error, so the engine retries the batch.
 */
export function createBatchTitleTranslator(options: BatchTitleTranslatorOptions) {
  return annotate(
    defineTool<TitleInput, { text: string }>({
      name: 'batch-title-translator',
      version: '1.0.0',
      description:
        'Translates a batch of chapter titles with one xml request (title rules + glossary).',
      async invoke(env, ctx) {
        const inputs = env.items ?? (Array.isArray(env.item) ? env.item : [env.item])
        // `chaptersToTitleInputs` emits the whole `# heading` line; the translator sees the title
        // without the markdown marker (same as `titleExtract` does for the per-title tool).
        const titles = inputs.map((input) => input.text.replace(/^#\s+/, '').trim())
        const titlesFile = join(options.chaptersDir, options.titlesFile ?? 'titles.json')
        const reused =
          options.reuseTitles === false
            ? new Map<string, string>()
            : loadReusedTitles(titlesFile, ctx)
        const ru: string[] = []
        const missing: { index: number; title: string }[] = []
        titles.forEach((title, index) => {
          const hit = reused.get(title)
          if (hit === undefined) missing.push({ index, title })
          else ru[index] = hit
        })
        if (missing.length > 0) {
          const call = options.call ?? resolveProcessLlm()?.schemaCall
          if (!call) {
            throw new LlmError(
              'batch-title-translator: no LLM backend available; pass options.call or install/configure a process-level LLM provider',
            )
          }
          const glossary = await loadGlossaryOrEmpty(options.chaptersDir)
          const prompt = buildTranslationPrompt({
            text: missing.map((entry) => entry.title).join('\n'),
            glossary,
            extraRules: TITLE_RULES,
            mode: 'xml',
          })
          const res = await call(
            {
              systemPrompt: prompt.systemPrompt,
              messages: [{ role: 'user', content: prompt.userPrompt }],
              temperature: 0.2,
              maxTokens: options.maxTokens ?? 2048,
            },
            ctx,
          )
          if (res.finishReason === 'length') {
            throw new LlmError('title batch truncated at maxTokens (finishReason: length)', {
              retryable: true,
            })
          }
          const lines = parseTranslationReply(res.content, 'xml').lines
          if (lines.length !== missing.length) {
            throw new LlmError(
              `title batch returned ${lines.length} line(s) for ${missing.length}`,
              { retryable: true },
            )
          }
          missing.forEach(({ index, title }, i) => {
            const line = lines[i] ?? ''
            const verdict = lintLineParity(title, line, { cyrillicSeverity: 'error' })
            if (!verdict.ok) throw new LineParityError(verdict, `title ${index + 1}`)
            ru[index] = line
          })
        }
        const reusedCount = titles.length - missing.length
        if (reusedCount > 0) {
          ctx.run.logger.info(`[titles] reused ${reusedCount}/${titles.length} from titles.json`)
        }
        const outs = titles.map((_, i) => ({ text: `# ${ru[i] ?? ''}` }))
        return withItem(env, (env.items ? outs : outs[0]) as { text: string })
      },
    }),
    tool('TL279', {
      name: 'batch-title-translator',
      description: 'Translates a batch of chapter titles with one xml request.',
      refs: ['UC059'],
    }),
    category(['translator']),
  )
}
