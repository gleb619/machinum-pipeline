import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { annotate, category, defineTool, itemArg, itemOf, tool, withItem } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { readCtx } from '../core/llm-config.js'
import { LlmError } from '../core/llm-errors.js'
import { resolveProcessLlm } from '../core/llm-install.js'
import type { SchemaDocLlmCall } from '../normalization/schema/llm.js'
import { buildTranslationPrompt } from '../normalization/translation-prompt.js'
import { parseTranslationReply } from '../normalization/translation-reply.js'
import { TITLE_RULES, loadGlossaryOrEmpty } from '../normalization/translation-stage.js'
import { LineParityError, lintLineParity } from '../verification/line-parity-linter.js'

export interface BatchTitleTranslatorOptions extends ChaptersDirOptions {
  /**
   * Backend for the batch request. Precedence: this option > process-level installed
   * provider / picked backend (`resolveProcessLlm().schemaCall`) > error at invoke.
   */
  call?: SchemaDocLlmCall
  /** Directory with `glossary.json`. */
  chaptersDir?: string
  /** Chapter directory URI/alias; used when `chaptersDir` is absent. Default `@chapters`. */
  chaptersUri?: string
  /**
   * Output budget of the single batch request. Default resolves through
   * `MT_TRANSLATE_TITLE_MAX_TOKENS` / `settings.translate.title.maxTokens`, else
   * {@link DEFAULT_TITLE_MAX_TOKENS}.
   */
  maxTokens?: number
  /** Reuse RU titles of an earlier stage from `chaptersDir/titlesFile`. Default `true`. */
  reuseTitles?: boolean
  /** Titles file name. Default `titles.json`. */
  titlesFile?: string
}

/** Output budget of the single title-batch request when no layer sets one. */
export const DEFAULT_TITLE_MAX_TOKENS = 4096

const TITLE_SETTINGS_KEY = 'translate.title.maxTokens'
const TITLE_ENV_KEY = 'MT_TRANSLATE_TITLE_MAX_TOKENS'

/**
 * Resolves the title batch budget: option > env `MT_TRANSLATE_TITLE_MAX_TOKENS` >
 * `settings.translate.title.maxTokens` > {@link DEFAULT_TITLE_MAX_TOKENS}. Env is the operator
 * override, so it wins over the project default (same chain as `resolveTranslateBodyConfig`).
 * A settings value must be a positive integer or numeric string (anything else throws naming the
 * key); an invalid env value falls back to the next layer silently, like the other env knobs.
 */
function resolveTitleMaxTokens(ctx: ToolContext, option: number | undefined): number {
  if (option !== undefined) return option
  const { settings, env } = readCtx(ctx)
  const rawEnv = env[TITLE_ENV_KEY]
  if (rawEnv !== undefined && rawEnv.trim() !== '') {
    const n = Number(rawEnv)
    if (Number.isInteger(n) && n > 0) return n
  }
  const rawSetting = settings[TITLE_SETTINGS_KEY]
  if (rawSetting !== undefined && rawSetting !== null && rawSetting !== '') {
    const n =
      typeof rawSetting === 'number'
        ? rawSetting
        : typeof rawSetting === 'string' && rawSetting.trim() !== ''
          ? Number(rawSetting)
          : Number.NaN
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(
        `Invalid settings.${TITLE_SETTINGS_KEY}: expected a positive integer, got ${JSON.stringify(rawSetting)}`,
      )
    }
    return n
  }
  return DEFAULT_TITLE_MAX_TOKENS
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
      args: [
        itemArg({
          type: 'object',
          description:
            'title batch: `{ text, targetLang, sourceLang? }` or an array of them (the whole package)',
        }),
      ],
      async invoke(env, ctx) {
        const chaptersDir = resolveChaptersDir(ctx, options)
        const payload = itemOf(env)
        const inputs = env.items ?? (Array.isArray(payload) ? payload : [payload])
        // `chaptersToTitleInputs` emits the whole `# heading` line; the translator sees the title
        // without the markdown marker (same as `titleExtract` does for the per-title tool).
        const titles = inputs.map((input) => input.text.replace(/^#\s+/, '').trim())
        const titlesFile = join(chaptersDir, options.titlesFile ?? 'titles.json')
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
          const glossary = await loadGlossaryOrEmpty(chaptersDir)
          const prompt = buildTranslationPrompt({
            text: missing.map((entry) => entry.title).join('\n'),
            glossary,
            extraRules: TITLE_RULES,
            mode: 'xml',
          })
          const maxTokens = resolveTitleMaxTokens(ctx, options.maxTokens)
          const res = await call(
            {
              systemPrompt: prompt.systemPrompt,
              messages: [{ role: 'user', content: prompt.userPrompt }],
              temperature: 0.2,
              maxTokens,
            },
            ctx,
          )
          if (res.finishReason === 'length') {
            throw new LlmError('title batch truncated at maxTokens (finishReason: length)', {
              retryable: true,
            })
          }
          if (res.content.trim() === '') {
            throw new LlmError(
              `title batch returned empty content (finishReason: ${res.finishReason ?? 'unknown'}, completionTokens: ${res.completionTokens}) — the model spent the ${maxTokens}-token budget on reasoning; raise settings translate.title.maxTokens / MT_TRANSLATE_TITLE_MAX_TOKENS or lower llm.reasoningEffort`,
              { retryable: true },
            )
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
