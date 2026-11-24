import { join } from 'node:path'
import { defineTool, setVariables, withItem } from '@mt/core'
import { readCtx } from '../../core/llm-config.js'
import { resolveProcessLlm } from '../../core/llm-install.js'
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
import type { TranslateWorkMode } from '../translation-prompt.js'
import { ask, askRawContent } from './ask.js'
import { pinnedTerms, translateTaggedChapter } from './chapter.js'
import { resolveTranslateBodyConfig, translateBlockLinesWarning } from './config.js'
import {
  TRANSLATE_SLOTS,
  loadChapterEntities,
  loadChapterSummary,
  loadChapterVocabulary,
  loadGlossaryOrEmpty,
  translateSlots,
} from './slots.js'
import type { TranslateSlot } from './slots.js'
import { titleOf } from './title.js'

// The chapter-body-translator tool: one line-by-line (or blocked) pass over `meta.chapters`.

export interface ChapterBodyTranslatorOptions {
  /**
   * LLM backend. Optional: an explicit `call` always wins; when omitted, the process-level
   * pick is used at invoke time (`resolveProcessLlm()?.schemaCall`), exactly like
   * {@link runPromptWithRetry}. Without either the tool throws instead of falling back.
   */
  call?: SchemaDocLlmCall
  /** Directory with `glossary.json` and `schema/{chapter<N>.summary.md, chapter<N>.entities.json, vocabulary.json}`. */
  chaptersDir: string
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
   * Candidate backends. Default: the picked backend twice (useful to prove the wiring; T260
   * will wire a real second backend). Each entry may pin `provider`/`model`/`baseUrl`/`use`.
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
  let warnedBlockLines = false
  let warnedScoredPerLine = false
  let loggedConfig = false
  let derivedGlossaryIndex: GlossaryIndex | undefined
  let derivedGlossaryIndexLoaded = false

  const priorTermsFromIndex = (chapter: number): string => {
    if (!derivedGlossaryIndexLoaded) {
      derivedGlossaryIndexLoaded = true
      derivedGlossaryIndex = readGlossaryIndex(join(options.chaptersDir, GLOSSARY_INDEX_FILE))
    }
    return derivedGlossaryIndex === undefined ? '' : renderPriorTerms(derivedGlossaryIndex, chapter)
  }

  return defineTool<{ text: string }, LineParityInput>({
    name: 'chapter-body-translator',
    version: '1.4.0',
    description:
      'Translates each tagged chapter line by line, or in measured blocks (glossary + summary injection, optional work mode).',
    async invoke(env, ctx) {
      const call = options.call ?? resolveProcessLlm()?.schemaCall
      if (call === undefined) {
        throw new Error(
          'createChapterBodyTranslator: no LLM backend - pass `call` or install a process LLM provider',
        )
      }
      const chapters = exField<string[]>(env, 'chapters') ?? []
      // titleTranslator's assemble slot returns a batch as `item: [...]` (no `items`)
      const outs = env.items ?? (Array.isArray(env.item) ? env.item : [env.item])
      const titles = outs.map((t) => titleOf(t.text))
      const slots = new Set(options.slots ?? translateSlots())
      const glossary = slots.has('glossary')
        ? await loadGlossaryOrEmpty(options.chaptersDir)
        : { terms: [] }
      const { env: runEnv } = readCtx(ctx)
      const cfg = resolveTranslateBodyConfig(ctx, options)
      const blockLines = Math.max(1, Math.floor(cfg.blockLines))
      const concurrency = cfg.concurrency
      const terms = cfg.terms ?? !(blockLines > 1)
      const scoredOn = options.scored ?? scoredEnabled(runEnv)
      const budget = resolveScoredBudget(runEnv)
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
          scoredStage = createScoredLlmStage({
            stage: 'translate',
            candidates: options.scoredCandidates ?? [{ id: 'primary' }, { id: 'secondary' }],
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
      const priorTerms: ((chapter: number) => string) | undefined =
        typeof options.priorTerms === 'function'
          ? options.priorTerms
          : options.priorTerms === true && priorTermsEnabled(runEnv)
            ? priorTermsFromIndex
            : undefined
      const pinned = pinnedTerms(glossary).length
      const pairs: LineParityInput[] = []
      const nums: number[] = []
      for (const [i, tagged] of chapters.entries()) {
        const n = chapterNumberOf(tagged, i + 1)
        if (options.log !== false) {
          ctx.run.logger.info(`[translate] chapter=${n} terms=${pinned}`)
        }
        const ru = await translateTaggedChapter(tagged, {
          glossary,
          summary: slots.has('summary') ? await loadChapterSummary(options.chaptersDir, n) : '',
          entities: slots.has('ner')
            ? await loadChapterEntities(options.chaptersDir, n, ctx)
            : undefined,
          vocabulary: slots.has('vocab')
            ? await loadChapterVocabulary(options.chaptersDir, n, ctx)
            : undefined,
          priorTerms: slots.has('priorTerms') ? (priorTerms?.(n) ?? '') : undefined,
          chapter: n,
          titleRu: titles[i] ?? '',
          concurrency,
          terms,
          memo,
          mode: options.mode,
          blockLines,
          maxTokens: cfg.maxTokens,
          ask: (system, user) => ask(call, system, user, ctx, options.mode, cfg.maxTokens),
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
            if (options.log === false) return
            ctx.run.logger.info(
              `[translate] chapter=${n} lines=${stats.lines} calls=${stats.calls} fallbackLines=${stats.fallbackLines}`,
            )
          },
        })
        pairs.push({ en: stripTerms(tagged), ru })
        nums.push(n)
      }
      return setVariables(
        { ...withItem(env, pairs[0] as LineParityInput), items: pairs },
        { chapterNums: nums, titlesRu: titles },
      )
    },
  })
}
