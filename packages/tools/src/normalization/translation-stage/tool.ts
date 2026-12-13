import { join } from 'node:path'
import {
  defineTool,
  itemArg,
  itemOf,
  metaArg,
  recordStageLlmUsage,
  setVariables,
  variableArg,
  withItem,
} from '@mt/core'
import type { ReportedTerm, ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../../core/chapters-uri.js'
import { readCtx } from '../../core/llm-config.js'
import { resolveProcessLlm } from '../../core/llm-install.js'
import { readCandidates } from '../../core/llm-picker.js'
import type { LineParityInput } from '../../verification/line-parity-linter.js'
import { exField } from '../fields.js'
import { chapterNumberOf } from '../glossary-extractor.js'
import {
  GLOSSARY_INDEX_FILE,
  priorTermsEnabled,
  readGlossaryIndex,
  renderPriorTerms,
} from '../glossary-index.js'
import type { GlossaryIndex } from '../glossary-index.js'
import type { SchemaDocLlmCall } from '../schema/llm.js'
import {
  type CandidateSpec,
  buildScoredCandidateCall,
  createScoredLlmStage,
  resolveScoredBudget,
  scoredEnabled,
} from '../scored-stage.js'
import { stripTerms } from '../term-tagger.js'
import type { Glossary } from '../term-tagger.js'
import { dedupeReportedTerms } from '../translation-prompt.js'
import type { TranslateWorkMode } from '../translation-prompt.js'
import { ask, askRawContent } from './ask.js'
import { injectedTermCount, translateTaggedChapter } from './chapter.js'
import {
  resolveSlotsTokenBudget,
  resolveTranslateBodyConfig,
  translateBlockLinesWarning,
} from './config.js'
import { DEFAULT_CONTEXT_SLOTS, promptContextSlots, resolveContextSlots } from './context-slots.js'
import type { ResolvedContextSlot, TranslateContextSlotSpec } from './context-slots.js'
import { TRANSLATE_SLOTS, loadGlossaryOrEmpty, translateSlots } from './slots.js'
import type { TranslateSlot } from './slots.js'
import { titleOf } from './title.js'

// The chapter-body-translator tool: one line-by-line (or blocked) pass over `meta.chapters`.

export interface ChapterBodyTranslatorOptions extends ChaptersDirOptions {
  /**
   * LLM backend. Optional: an explicit `call` always wins; when omitted, the process-level
   * pick is used at invoke time (`resolveProcessLlm()?.schemaCall`), exactly like
   * {@link runPromptWithRetry}. Without either the tool throws instead of falling back.
   */
  call?: SchemaDocLlmCall
  /** Directory with `glossary.json` and `schema/{chapter<N>.summary.md, chapter<N>.entities.json, vocabulary.json}`. */
  chaptersDir?: string
  /** Chapter directory URI/alias; used when `chaptersDir` is absent. Default `@chapters`. */
  chaptersUri?: string
  /** Log one request-accounting line per chapter. Default: true. */
  log?: boolean
  /** Work mode of the translation prompt. Default: `'plain'` (backward compatible). */
  mode?: TranslateWorkMode
  /**
   * Prompt-context slots to inject. Default: `MT_TRANSLATE_SLOTS`, else all four
   * ({@link TRANSLATE_SLOTS}). Disabled slots are neither read nor rendered.
   */
  slots?: TranslateSlot[]
  /**
   * Slot descriptors (name, loader, priority, token cap) used to render and budget the context
   * blocks. Default: {@link DEFAULT_CONTEXT_SLOTS}. Absent artefacts are skipped silently;
   * `MT_TRANSLATE_SLOTS_STRICT=1` still throws. Names stay restricted to {@link TranslateSlot}.
   */
  contextSlots?: TranslateContextSlotSpec[]
  /**
   * Consecutive body lines per LLM request (`xml` mode). Resolved by
   * {@link resolveTranslateBodyConfig}: option > env `MT_TRANSLATE_BLOCK_LINES` >
   * `settings.translate.body.blockLines` > `1`. Block mode cuts the free-tier request count by
   * ~10× while keeping per-line verification. Above {@link TRANSLATE_BLOCK_LINES_SAFE_MAX} the
   * step logs one `warn`: free-tier models drift on structure, so the size is a measured
   * trade-off, not a free win.
   */
  blockLines?: number
  /**
   * Output budget of every request, capped at {@link TRANSLATE_MAX_TOKENS_CAP}. Default depends
   * on the resolved block size: 2048 per line, 8192 for blocks. Resolved like {@link blockLines}
   * (env `MT_TRANSLATE_MAX_TOKENS`, `settings.translate.body.maxTokens`).
   */
  maxTokens?: number
  /**
   * Paragraph concurrency. Resolved like {@link blockLines} (env `MT_TRANSLATE_CONCURRENCY`,
   * `settings.translate.body.concurrency`); default 1.
   */
  concurrency?: number
  /**
   * Ask the model for the `<terms>[]</terms>` report. Overrides `MT_TRANSLATE_TERMS` and the
   * mode-aware default (block mode off, per-line mode on).
   */
  terms?: boolean
  /**
   * "Terms established in earlier chapters" prompt block. `true` reads
   * `chaptersDir/glossary-index.json` lazily (once per tool instance, disabled by
   * `MT_PRIOR_TERMS=0`); a function renders the block itself. Absent = no block.
   */
  priorTerms?: boolean | ((chapter: number) => string)
  /**
   * Run each block prompt against N candidates in parallel, score the replies and keep the
   * winner (T257). Off by default; `MT_SCORED=1` enables it. Per-line mode is never scored.
   */
  scored?: boolean
  /**
   * Candidate backends. Default: `settings["llm.candidates.translate"]` / `MT_CANDIDATES_JSON`
   * (see `readCandidates`), else the picked backend twice (useful to prove the wiring).
   * Each entry may pin `provider`/`model`/`baseUrl`/`use`.
   */
  scoredCandidates?: CandidateSpec[]
}

/**
 * Body step after `titleTranslator`: translates every tagged chapter of `meta.chapters` line by
 * line (glossary + summary injection) and emits `{ en, ru }` pairs (`items`) plus
 * variables `chapterNums` / `titlesRu`. Replies that passed the line check are memoised, so
 * engine retries only re-send the failed lines.
 */
export function createChapterBodyTranslator(options: ChapterBodyTranslatorOptions) {
  const memo = new Map<string, string>() // survives engine retries of this step
  /** Per-chapter resolved slot blocks; insertion-order LRU so parts of one chapter share one load. */
  const slotCache = new Map<number, ResolvedContextSlot[]>()
  const SLOT_CACHE_MAX = 8
  let warnedBlockLines = false
  let warnedScoredPerLine = false
  let loggedConfig = false
  let derivedGlossaryIndex: GlossaryIndex | undefined
  let derivedGlossaryIndexLoaded = false
  let derivedGlossaryIndexDir: string | undefined
  let glossaryCache: { chaptersDir: string; glossary: Glossary } | undefined

  const priorTermsFromIndex = (chapter: number, chaptersDir: string): string => {
    if (!derivedGlossaryIndexLoaded || derivedGlossaryIndexDir !== chaptersDir) {
      derivedGlossaryIndexLoaded = true
      derivedGlossaryIndexDir = chaptersDir
      derivedGlossaryIndex = readGlossaryIndex(join(chaptersDir, GLOSSARY_INDEX_FILE))
    }
    return derivedGlossaryIndex === undefined ? '' : renderPriorTerms(derivedGlossaryIndex, chapter)
  }

  const slotCacheGet = (chapter: number): ResolvedContextSlot[] | undefined => {
    const hit = slotCache.get(chapter)
    if (hit === undefined) return undefined
    slotCache.delete(chapter)
    slotCache.set(chapter, hit)
    return hit
  }

  const slotCacheSet = (chapter: number, blocks: ResolvedContextSlot[]): void => {
    slotCache.set(chapter, blocks)
    while (slotCache.size > SLOT_CACHE_MAX) {
      const oldest = slotCache.keys().next().value
      if (oldest === undefined) break
      slotCache.delete(oldest)
    }
  }

  /** Slot descriptors for this invoke: `priorTerms` follows the `priorTerms` option. */
  const specsFor = (
    priorTerms: ((chapter: number) => string) | undefined,
  ): readonly TranslateContextSlotSpec[] => {
    const base = options.contextSlots ?? DEFAULT_CONTEXT_SLOTS
    if (typeof options.priorTerms === 'function') {
      const render = options.priorTerms
      return base.map((spec) =>
        spec.name === 'priorTerms'
          ? {
              ...spec,
              loader: ({ chapter }: { chaptersDir: string; chapter: number; ctx: ToolContext }) =>
                Promise.resolve(render(chapter)),
            }
          : spec,
      )
    }
    if (options.priorTerms === true && priorTerms !== undefined) return base
    return base.filter((spec) => spec.name !== 'priorTerms')
  }

  return defineTool<{ text: string }, LineParityInput>({
    name: 'chapter-body-translator',
    version: '1.4.0',
    description:
      'Translates each tagged chapter line by line, or in measured blocks (glossary + summary injection, optional work mode).',
    args: [
      itemArg({
        type: 'object',
        description: 'title packet `{ text }` or tagged part; batches arrive via `items`',
      }),
      variableArg({
        name: 'chapters',
        type: 'string[]',
        description: 'tagged chapters to translate (fallback: meta.chapters)',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        required: false,
        description: 'chapter number of a per-part item (part mode)',
      }),
      metaArg({
        name: 'titleRu',
        type: 'string',
        required: false,
        description: 'RU title of a per-part item (part mode)',
      }),
      variableArg({
        name: 'chapterNums',
        type: 'number[]',
        direction: 'out',
        description: 'chapter numbers of the translated parts',
      }),
      variableArg({
        name: 'titlesRu',
        type: 'string[]',
        direction: 'out',
        description: 'RU titles of the translated parts',
      }),
    ],
    async invoke(env, ctx) {
      const chaptersDir = resolveChaptersDir(ctx, options)
      const call = options.call ?? resolveProcessLlm()?.schemaCall
      if (call === undefined) {
        throw new Error(
          'createChapterBodyTranslator: no LLM backend - pass `call` or install a process LLM provider',
        )
      }
      const chapters = exField<string[]>(env, 'chapters') ?? []
      // titleTranslator's assemble slot returns a batch as `item: [...]` (no `items`)
      const payload = itemOf(env)
      const outs = env.items ?? (Array.isArray(payload) ? payload : [payload])
      const titles = outs.map((t) => titleOf(typeof t === 'string' ? t : (t?.text ?? '')))
      const slots = new Set(options.slots ?? translateSlots())
      const { env: runEnv } = readCtx(ctx)
      const cfg = resolveTranslateBodyConfig(ctx, options)
      const blockLines = Math.max(1, Math.floor(cfg.blockLines))
      const concurrency = cfg.concurrency
      const terms = cfg.terms ?? !(blockLines > 1)
      const scoredOn = options.scored ?? scoredEnabled(runEnv)
      const budget = resolveScoredBudget(runEnv)
      const priorTerms: ((chapter: number) => string) | undefined =
        typeof options.priorTerms === 'function'
          ? options.priorTerms
          : options.priorTerms === true && priorTermsEnabled(runEnv)
            ? (chapter: number) => priorTermsFromIndex(chapter, chaptersDir)
            : undefined
      const specs = promptContextSlots(specsFor(priorTerms))
      const slotsBudget = resolveSlotsTokenBudget(ctx)
      /** Renders (LRU-cached) the resolved slot blocks of one chapter and logs them once. */
      const slotsFor = async (n: number): Promise<ResolvedContextSlot[]> => {
        const hit = slotCacheGet(n)
        if (hit !== undefined) return hit
        const resolved = await resolveContextSlots({
          specs,
          selected: slots,
          chaptersDir,
          chapter: n,
          ctx,
          budgetTokens: slotsBudget,
        })
        slotCacheSet(n, resolved)
        if (options.log !== false) {
          ctx.run.logger.info(
            `[translate] chapter=${n} slots=${resolved.map((block) => block.name).join(',') || 'none'}`,
          )
        }
        return resolved
      }
      const blockOf = (resolved: ResolvedContextSlot[], name: TranslateSlot): string =>
        resolved.find((block) => block.name === name)?.text ?? ''
      /** The pinned glossary of `chaptersDir`, parsed once per directory like the slot blocks. */
      const glossaryFor = async (dir: string): Promise<Glossary> => {
        if (glossaryCache?.chaptersDir !== dir) {
          glossaryCache = { chaptersDir: dir, glossary: await loadGlossaryOrEmpty(dir) }
        }
        return glossaryCache.glossary
      }
      let scoredStage: ReturnType<typeof createScoredLlmStage> | undefined
      if (scoredOn) {
        if (blockLines <= 1) {
          if (!warnedScoredPerLine) {
            warnedScoredPerLine = true
            ctx.run.logger.warn(
              '[scored] ignored: scored candidates need block mode (MT_TRANSLATE_BLOCK_LINES > 1)',
            )
          }
        } else {
          const configured =
            options.scoredCandidates ??
            readCandidates('translate', runEnv, join(readCtx(ctx).projectRoot, 'mt.json'))
          scoredStage = createScoredLlmStage({
            stage: 'translate',
            candidates:
              configured.length > 0 ? configured : [{ id: 'primary' }, { id: 'secondary' }],
            buildCall: (candidate) =>
              buildScoredCandidateCall(candidate, call, ctx, budget.timeoutMs),
            maxCandidates: budget.maxCandidates,
            minGap: budget.minGap,
            ...(budget.timeoutMs !== undefined ? { timeoutMs: budget.timeoutMs } : {}),
          })
        }
      }
      if (!loggedConfig) {
        loggedConfig = true
        ctx.run.logger.info(
          `[translate] block=${blockLines} conc=${concurrency} terms=${terms ? 'on' : 'off'}`,
        )
      }
      if (!warnedBlockLines) {
        const warning = translateBlockLinesWarning(blockLines)
        if (warning) {
          warnedBlockLines = true
          ctx.run.logger.warn(`[translate] ${warning}`)
        }
      }
      const pairs: LineParityInput[] = []
      const nums: number[] = []
      // Legacy mode: `meta.chapters` carries whole tagged chapters and `items` the title packets.
      // Per-part mode (chunks:// flow): each item is one tagged part; meta carries
      // chapterNum/partIndex/partCount and the RU title (heading only on part 0).
      const jobs = (
        chapters.length > 0
          ? chapters.map((tagged, i) => ({
              tagged,
              n: chapterNumberOf(tagged, i + 1),
              titleRu: titles[i] ?? '',
            }))
          : outs.map((out, i) => {
              const text = typeof out === 'string' ? out : (out?.text ?? '')
              return {
                tagged: text,
                n:
                  typeof env.meta.chapterNum === 'number'
                    ? env.meta.chapterNum
                    : chapterNumberOf(text, i + 1),
                titleRu:
                  typeof env.meta.titleRu === 'string' ? env.meta.titleRu : (titles[i] ?? ''),
              }
            })
      ) as Array<{ tagged: string; n: number; titleRu: string }>
      for (const job of jobs) {
        const n = job.n
        const resolved = await slotsFor(n)
        const glossary = await glossaryFor(chaptersDir)
        if (options.log !== false) {
          ctx.run.logger.info(
            `[translate] chapter=${n} terms=${injectedTermCount(job.tagged, glossary, n)}`,
          )
        }
        /** Raw `<terms>` reports of this chapter's replies, in reply order (deduped at the end). */
        const reported: ReportedTerm[] = []
        const reportTerms = (terms: readonly ReportedTerm[]): void => {
          for (const term of terms) reported.push(term)
        }
        let retries = 0
        const ru = await translateTaggedChapter(job.tagged, {
          glossary,
          summary: blockOf(resolved, 'summary'),
          entities: blockOf(resolved, 'ner'),
          vocabulary: blockOf(resolved, 'vocab'),
          priorTerms: blockOf(resolved, 'priorTerms'),
          chapter: n,
          titleRu: job.titleRu,
          concurrency,
          terms,
          memo,
          mode: options.mode,
          blockLines,
          maxTokens: cfg.maxTokens,
          onTerms: reportTerms,
          onBlockRetry: (reason) => {
            if (reason.startsWith('retry:')) retries += 1
            if (options.log !== false) {
              ctx.run.logger.info(`[translate] chapter=${n} retry=${reason}`)
            }
          },
          ask: (system, user) =>
            ask(call, system, user, ctx, options.mode, cfg.maxTokens, reportTerms),
          askRaw: (system, user) => askRawContent(call, system, user, ctx, cfg.maxTokens),
          ...(scoredStage
            ? {
                askScored: async (system, user, source, maxTokens) => {
                  const result = await scoredStage.ask(system, user, ctx, {
                    source,
                    chapter: n,
                    exchangeId: env.id,
                    maxTokens,
                    temperature: 0.2,
                  })
                  return result ? { content: result.content, requests: result.requests } : undefined
                },
              }
            : {}),
          onStats: (stats) => {
            recordStageLlmUsage(
              ctx.run.metrics,
              ['chapter-body-translator'],
              { calls: stats.calls, cacheHits: stats.cacheHits },
              {
                runId: ctx.run.runId,
                pipelineId: ctx.run.pipelineId,
                stepName: ctx.step?.stepId ?? 'chapter-body-translator',
                toolName: 'chapter-body-translator',
                exchangeId: env.id,
              },
            )
            if (options.log === false) return
            ctx.run.logger.info(
              `[translate] chapter=${n} lines=${stats.lines} calls=${stats.calls} cacheHits=${stats.cacheHits} fallbackLines=${stats.fallbackLines} retries=${retries}`,
            )
          },
        })
        const termsReport = dedupeReportedTerms(reported)
        pairs.push({
          en: stripTerms(job.tagged),
          ru,
          ...(termsReport.length > 0 ? { terms: termsReport } : {}),
        })
        nums.push(n)
      }
      return setVariables(
        { ...withItem(env, pairs[0] as LineParityInput), items: pairs },
        { chapterNums: nums, titlesRu: titles },
      )
    },
  })
}
