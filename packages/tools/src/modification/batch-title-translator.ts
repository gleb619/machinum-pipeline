import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  annotate,
  category,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  tool,
  withItem,
} from '@mt/core'
import type { Exchange, Stage, ToolContext } from '@mt/core'
import { TITLE_ENV_KEY, TITLE_SETTINGS_KEY } from '../constants.js'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { readCtx } from '../core/llm-config.js'
import { LlmError } from '../core/llm-errors.js'
import { resolveProcessLlm } from '../core/llm-install.js'
import { toolStageChain } from '../core/stage-chain.js'
import { chapterNumberOf } from '../normalization/glossary-extractor.js'
import type { SchemaDocLlmCall } from '../normalization/schema/llm.js'
import { compileTermMatcher } from '../normalization/term-tagger.js'
import type { Glossary } from '../normalization/term-tagger.js'
import { buildTranslationPrompt } from '../normalization/translation-prompt.js'
import { parseTranslationReply } from '../normalization/translation-reply.js'
import { TITLE_RULES, loadGlossaryOrEmpty } from '../normalization/translation-stage.js'
import {
  LineParityError,
  type LineParityReport,
  lintLineParity,
} from '../verification/line-parity-linter.js'
import { readChapterDoc } from './chapter-doc.js'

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

/** A title failed only the Cyrillic floor: proper nouns kept in Latin are not a broken batch. */
function isCyrillicFloorOnly(report: LineParityReport): boolean {
  return report.issues
    .filter((issue) => issue.severity === 'error')
    .every((issue) => issue.code === 'low-cyrillic')
}

/**
 * Chapter number for every title of the batch, read from the `chapters` variable
 * (`chaptersToTitleInputs` stashes the EN markdown of exactly this batch). Absent variable means
 * the tool was called outside that chain: then no ru doc can be matched safely.
 */
function chapterNumbersOf(env: Exchange<TitleInput>, count: number): number[] | undefined {
  const chapters = getVariable<string[]>(env, 'chapters')
  // Exact length: a stale whole-book variable must not shift the batch onto other chapters' docs.
  if (!Array.isArray(chapters) || chapters.length !== count) return undefined
  return Array.from({ length: count }, (_, index) =>
    chapterNumberOf(chapters[index] ?? '', index + 1),
  )
}

/** RU title already pasted into `chapters/ru/chapter<N>.md` (frontmatter title, else H1). */
async function pastedTitleOf(chaptersDir: string, chapterNum: number): Promise<string | undefined> {
  const path = join(chaptersDir, 'ru', `chapter${chapterNum}.md`)
  if (!existsSync(path)) return undefined
  const doc = readChapterDoc(await readFile(path, 'utf-8'))
  const metaTitle = doc.meta?.title
  const title =
    typeof metaTitle === 'string' && metaTitle.trim() !== ''
      ? metaTitle.trim()
      : doc.chapter.title.trim()
  return title === '' ? undefined : title
}

interface TitleFallback {
  titleEn: string
  line: string
  chaptersDir: string
  chapterNum?: number
  glossary: Glossary
  report: LineParityReport
}

/**
 * Per-title recovery for a translation that failed only the Cyrillic floor (T550): keep the RU
 * title already pasted into the chapter doc, else apply the editor-pinned glossary renders, else
 * keep the batch line. The batch never fails the whole book for one proper-noun title.
 */
async function fallbackTitle(
  input: TitleFallback,
  index: number,
  ctx: ToolContext,
): Promise<string> {
  const { titleEn, line, chaptersDir, chapterNum, glossary, report } = input
  const where = `title ${index + 1}`
  if (chapterNum !== undefined) {
    const pasted = await pastedTitleOf(chaptersDir, chapterNum)
    if (pasted !== undefined && lintLineParity(titleEn, pasted, { cyrillicSeverity: 'error' }).ok) {
      ctx.run.logger.warn(
        `[titles] ${where} kept from ru doc: batch Cyrillic ${report.cyrillicRatio} below floor`,
      )
      return pasted
    }
  }
  const pinned = applyGlossaryRus(line, glossary)
  if (pinned !== line && lintLineParity(titleEn, pinned, { cyrillicSeverity: 'error' }).ok) {
    ctx.run.logger.warn(
      `[titles] ${where} glossary transliteration applied: batch Cyrillic ${report.cyrillicRatio} below floor`,
    )
    return pinned
  }
  ctx.run.logger.warn(
    `[titles] ${where} accepted below the Cyrillic floor (${report.cyrillicRatio}): no ru doc or glossary render`,
  )
  return line
}

/** Replaces every glossary term that carries an editor-pinned RU render (longest surface wins). */
function applyGlossaryRus(line: string, glossary: Glossary): string {
  const ruOf = new Map<string, string>()
  for (const term of glossary.terms) {
    const ru = typeof term.ru === 'string' ? term.ru.trim() : ''
    if (ru !== '') ruOf.set(term.id, ru)
  }
  const { regex, idOf } = compileTermMatcher(glossary)
  if (ruOf.size === 0 || regex === null) return line
  return line.replace(regex, (match) => ruOf.get(idOf.get(match) ?? '') ?? match)
}

const batchTitleTranslatorToolAnnotation = tool('TL279', {
  name: 'batch-title-translator',
  description: 'Translates a batch of chapter titles with one xml request.',
  refs: ['UC059'],
})

/** Stage payload: the batch, its titles and the resolved title file. */
interface TitleBatch {
  env: Exchange<TitleInput>
  inputs: TitleInput[]
  titles: string[]
  chapterNumbers: number[] | undefined
  chaptersDir: string
  titlesFile: string
}

/** Stage payload after `reuse`: the RU titles already known and the titles still to translate. */
interface TitleReuse extends TitleBatch {
  ru: string[]
  missing: { index: number; title: string }[]
}

/** The single batch request (backend, prompt, budget) when any title is missing. */
interface TitleRequest {
  call: SchemaDocLlmCall
  prompt: ReturnType<typeof buildTranslationPrompt>
  maxTokens: number
}

/** Stage payload after `prompt`: the loaded glossary and the request, or `undefined` when nothing is missing. */
interface TitlePrompt extends TitleReuse {
  glossary: Glossary
  request: TitleRequest | undefined
}

/** Stage payload after `call`: the raw reply, or `undefined` when nothing was sent. */
interface TitleCalled extends TitlePrompt {
  response: Awaited<ReturnType<SchemaDocLlmCall>> | undefined
}

/** Stage payload after `parse`: the reply lines, one per missing title. */
interface TitleParsed extends TitleCalled {
  lines: string[]
}

/** Stage payload after `lint`: a fully populated RU title list. */
interface TitleLinted extends TitleParsed {
  ru: string[]
}

/**
 * Translates the whole title batch of a `batch://?size=5` subflow in ONE `xml` request instead
 * of one request per chapter (~21 title calls per book otherwise). The prompt keeps the title
 * rules and glossary of `createGlossaryTitleTranslator`; every title is parity-checked on its
 * own and a bad batch throws a retryable error, so the engine retries the batch.
 */
export function createBatchTitleTranslator(options: BatchTitleTranslatorOptions) {
  const stages: [
    Stage<Exchange<TitleInput>, TitleBatch, ToolContext>,
    Stage<TitleBatch, TitleReuse, ToolContext>,
    Stage<TitleReuse, TitlePrompt, ToolContext>,
    Stage<TitlePrompt, TitleCalled, ToolContext>,
    Stage<TitleCalled, TitleParsed, ToolContext>,
    Stage<TitleParsed, TitleLinted, ToolContext>,
    Stage<TitleLinted, Exchange<{ text: string }>, ToolContext>,
  ] = [
    defineStage<Exchange<TitleInput>, TitleBatch, ToolContext>('collect', (env, ctx) => {
      const chaptersDir = resolveChaptersDir(ctx, options)
      const payload = itemOf(env)
      const inputs: TitleInput[] = env.items ?? (Array.isArray(payload) ? payload : [payload])
      // `chaptersToTitleInputs` emits the whole `# heading` line; the translator sees the title
      // without the markdown marker (same as `titleExtract` does for the per-title tool).
      const titles = inputs.map((input) => input.text.replace(/^#\s+/, '').trim())
      return {
        env,
        inputs,
        titles,
        chapterNumbers: chapterNumbersOf(env, titles.length),
        chaptersDir,
        titlesFile: join(chaptersDir, options.titlesFile ?? 'titles.json'),
      }
    }),
    defineStage<TitleBatch, TitleReuse, ToolContext>('reuse', (s, ctx) => {
      const reused =
        options.reuseTitles === false
          ? new Map<string, string>()
          : loadReusedTitles(s.titlesFile, ctx)
      const ru: string[] = []
      const missing: { index: number; title: string }[] = []
      s.titles.forEach((title, index) => {
        const hit = reused.get(title)
        if (hit === undefined) missing.push({ index, title })
        else ru[index] = hit
      })
      return { ...s, ru, missing }
    }),
    defineStage<TitleReuse, TitlePrompt, ToolContext>('prompt', async (s, ctx) => {
      if (s.missing.length === 0) return { ...s, glossary: { terms: [] }, request: undefined }
      const call = options.call ?? resolveProcessLlm()?.schemaCall
      if (!call) {
        throw new LlmError(
          'batch-title-translator: no LLM backend available; pass options.call or install/configure a process-level LLM provider',
        )
      }
      const glossary = await loadGlossaryOrEmpty(s.chaptersDir)
      const prompt = buildTranslationPrompt({
        text: s.missing.map((entry) => entry.title).join('\n'),
        glossary,
        extraRules: TITLE_RULES,
        mode: 'xml',
      })
      const maxTokens = resolveTitleMaxTokens(ctx, options.maxTokens)
      return { ...s, glossary, request: { call, prompt, maxTokens } }
    }),
    defineStage<TitlePrompt, TitleCalled, ToolContext>('call', async (s, ctx) => {
      if (s.request === undefined) return { ...s, response: undefined }
      const res = await s.request.call(
        {
          systemPrompt: s.request.prompt.systemPrompt,
          messages: [{ role: 'user', content: s.request.prompt.userPrompt }],
          temperature: 0.2,
          maxTokens: s.request.maxTokens,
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
          `title batch returned empty content (finishReason: ${res.finishReason ?? 'unknown'}, completionTokens: ${res.completionTokens}) — the model spent the ${s.request.maxTokens}-token budget on reasoning; raise settings translate.title.maxTokens / MT_TRANSLATE_TITLE_MAX_TOKENS or lower llm.reasoningEffort`,
          { retryable: true },
        )
      }
      return { ...s, response: res }
    }),
    defineStage<TitleCalled, TitleParsed, ToolContext>('parse', (s) => {
      if (s.response === undefined) return { ...s, lines: [] }
      const lines = parseTranslationReply(s.response.content, 'xml').lines
      if (lines.length !== s.missing.length) {
        throw new LlmError(`title batch returned ${lines.length} line(s) for ${s.missing.length}`, {
          retryable: true,
        })
      }
      return { ...s, lines }
    }),
    defineStage<TitleParsed, TitleLinted, ToolContext>('lint', async (s, ctx) => {
      const ru = [...s.ru]
      for (const [i, { index, title }] of s.missing.entries()) {
        const line = (s.lines[i] ?? '').trim()
        const verdict = lintLineParity(title, line, { cyrillicSeverity: 'error' })
        if (verdict.ok) {
          ru[index] = line
          continue
        }
        // A proper noun that stays Latin only lowers the share of Cyrillic letters; the
        // batch keeps that title instead of failing every chapter in it (T550). Any other
        // hard error is still a retryable batch failure.
        if (line === '' || !isCyrillicFloorOnly(verdict)) {
          throw new LineParityError(verdict, `title ${index + 1}`)
        }
        ru[index] = await fallbackTitle(
          {
            titleEn: title,
            line,
            chaptersDir: s.chaptersDir,
            chapterNum: s.chapterNumbers?.[index],
            glossary: s.glossary,
            report: verdict,
          },
          index,
          ctx,
        )
      }
      return { ...s, ru }
    }),
    defineStage<TitleLinted, Exchange<{ text: string }>, ToolContext>('assemble', (s, ctx) => {
      const reusedCount = s.titles.length - s.missing.length
      if (reusedCount > 0) {
        ctx.run.logger.info(`[titles] reused ${reusedCount}/${s.titles.length} from titles.json`)
      }
      const outs = s.titles.map((_, i) => ({ text: `# ${s.ru[i] ?? ''}` }))
      return withItem(s.env, (s.env.items ? outs : outs[0]) as { text: string })
    }),
  ]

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
        const chain = toolStageChain<Exchange<TitleInput>, Exchange<{ text: string }>, ToolContext>(
          'batch-title-translator',
          ctx,
          env.id,
          ...stages,
        )
        return chain(env, ctx)
      },
    }),
    batchTitleTranslatorToolAnnotation,
    category(['translator']),
  )
}

annotate(createBatchTitleTranslator, batchTitleTranslatorToolAnnotation)
