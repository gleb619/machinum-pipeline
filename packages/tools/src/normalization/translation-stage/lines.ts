import type { ReportedTerm } from '@mt/core'
import { LlmError } from '../../core/llm-errors.js'
import { LineParityError, lintLineParity } from '../../verification/line-parity-linter.js'
import { stripTerms } from '../term-tagger.js'
import type { Glossary } from '../term-tagger.js'
import {
  buildTranslationPrompt,
  cleanTranslation,
  joinReplyLines,
  parseReportedTerms,
} from '../translation-prompt.js'
import type { TranslateWorkMode } from '../translation-prompt.js'
import {
  BlockIdSetError,
  assertCompleteBlockIdSet,
  blockReplyEntries,
  parseReply,
} from '../translation-reply.js'
import { DEFAULT_TRANSLATE_MAX_TOKENS } from './config.js'
import { debugDump } from './debug.js'

/** One non-blank body line of a chapter, with its index in the source line array. */
export interface LineJob {
  index: number
  text: string
}

/** Per-chapter request accounting (logged as `translate chapter=… lines=… calls=…`). */
export interface TranslateChapterStats {
  /** Non-blank body lines of the chapter (the heading and fenced code excluded). */
  lines: number
  /** LLM requests actually sent: memo hits, skipped and replayed lines are not counted. */
  calls: number
  /** Lines served from the per-line memo instead of a request. */
  cacheHits: number
  /** Lines recovered with a per-line request after their block failed. */
  fallbackLines: number
}

/**
 * What a failed block attempt leads to. A `skip:` reason goes straight to the per-line requests;
 * a `retry:` reason re-sends the block once. Reported through
 * {@link TranslateLinesOptions.onBlockRetry}.
 */
export type TranslateBlockRetryReason =
  | 'retry:llm-error'
  | 'retry:partial'
  | 'retry:unknown'
  | 'skip:block-id-set'

export interface TranslateLinesOptions {
  glossary: Glossary
  summary: string
  /**
   * Ask the model for the `<terms>[]</terms>` report. Default: `translateTermsEnabled()`
   * (`MT_TRANSLATE_TERMS=off` disables).
   */
  terms?: boolean
  /** Pre-rendered named-entity block; empty = no block. */
  entities?: string
  /** Pre-rendered recurring-term block; empty = no block. */
  vocabulary?: string
  /** Pre-rendered "terms established in earlier chapters" block; empty = no block. */
  priorTerms?: string
  /** Chapter number of `tagged`: term state (ru/gender timelines) resolves at this chapter. */
  chapter?: number
  /** Translated `# ` heading text (without the `# `). */
  titleRu: string
  concurrency: number
  /** Sends one prompt, returns the cleaned reply. */
  ask: (system: string, user: string) => Promise<string>
  /**
   * Sends one prompt, returns the raw model content (no clean/parse). Block mode needs the raw
   * structured reply to recover the lines a partial reply did produce; it falls back to `ask`
   * when absent, which only works if `ask` returns that raw reply.
   */
  askRaw?: (system: string, user: string) => Promise<string>
  /** Per-line memo of replies that already passed the line check (retry skips them). */
  memo?: Map<string, string>
  /**
   * Receives the `<terms>` report of every reply this chapter sends, in reply order (dedupe is the
   * caller's job — see `dedupeReportedTerms`). The block is metadata, so it never reaches the
   * chapter text: without this sink the report parsed from the reply would be lost.
   */
  onTerms?: (terms: readonly ReportedTerm[]) => void
  /**
   * Scored-candidate fan-out for a block prompt (`MT_SCORED=1`). Returns the winning reply, or
   * `undefined` when every candidate failed so the caller keeps the ordinary single-call path.
   */
  askScored?: (
    system: string,
    user: string,
    source: string,
    maxTokens: number,
  ) => Promise<{ content: string; requests: number } | undefined>
  /** Work mode of the per-line translation prompt. Default: `'plain'` (backward compatible). */
  mode?: TranslateWorkMode
  /**
   * Consecutive body lines per LLM request in `xml` mode. Default `1` = one request per line
   * (historical behaviour). A truncated, empty or partial block reply is retried once; one whose
   * ids do not fit, or whose only undelivered line carries a repeated id, is not, because the
   * retry repeats the same structural failure. Lines the block still misses fall back to per-line
   * requests, so a chapter keeps its 1:1 line mapping either way.
   */
  blockLines?: number
  /** Output budget of every request. Default 2048; raise it for thinking models. */
  maxTokens?: number
  /** Called for every block attempt that does not deliver the whole block, with its retry decision. */
  onBlockRetry?: (reason: TranslateBlockRetryReason) => void
  /** Called once per chapter, also when a line fails (the engine then retries the step). */
  onStats?: (stats: TranslateChapterStats) => void
}

export async function* lines<T>(xs: readonly T[]): AsyncIterable<T> {
  yield* xs
}

export function chunk<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}

export function linePrompt(job: LineJob, opts: TranslateLinesOptions) {
  return buildTranslationPrompt({
    text: job.text,
    glossary: opts.glossary,
    summary: opts.summary,
    entities: opts.entities,
    vocabulary: opts.vocabulary,
    priorTerms: opts.priorTerms,
    mode: opts.mode,
    chapter: opts.chapter,
    terms: opts.terms,
  })
}

export function promptKey(prompt: { systemPrompt: string; userPrompt: string }): string {
  return JSON.stringify([prompt.systemPrompt, prompt.userPrompt])
}

/** Translates one body line (plain single-line request), reusing the per-line memo. */
export async function translateLine(
  job: LineJob,
  opts: TranslateLinesOptions,
  stats: TranslateChapterStats,
): Promise<string> {
  const prompt = linePrompt(job, opts)
  const key = promptKey(prompt)
  const hit = opts.memo?.get(key)
  if (hit !== undefined) {
    stats.cacheHits += 1
    return hit
  }
  stats.calls += 1
  // plain mode: the model sometimes splits a long line: join it back (empty/bracket/other
  // faults still fail); other modes and multi-line units keep the reply's own line structure
  const reply = await opts.ask(prompt.systemPrompt, prompt.userPrompt)
  // The prompt asks for the translation plus one trailing `<terms>` report block, and the
  // model obeys literally: without this cleanup the block lands in the chapter text. An `ask`
  // that already parsed the reply reports `[]` here, so the block is never counted twice.
  const { clean, terms } = parseReply(reply)
  opts.onTerms?.(terms)
  // Only a single-line unit may be joined back: models split one long line, but a multi-line
  // unit keeps its reply as-is so its own line structure stays intact for the parity check.
  const plainJoin = (opts.mode === undefined || opts.mode === 'plain') && !job.text.includes('\n')
  const ru = plainJoin ? joinReplyLines(clean) : clean
  // parity is checked against the source line, not the (mode-wrapped) user prompt
  const verdict = lintLineParity(stripTerms(job.text), ru, {
    cyrillicSeverity: 'warn',
    untranslatedSeverity: 'error',
  })
  if (!verdict.ok) {
    debugDump(
      opts.chapter,
      `line-${job.index + 1}-fail`,
      `${verdict.issues.map((i) => `${i.severity} ${i.code}: ${i.message}`).join('\n')}\n--- src ---\n${job.text}\n--- ru ---\n${ru}\n`,
    )
    throw new LineParityError(verdict, `chapter line ${job.index + 1}`)
  }
  opts.memo?.set(key, ru)
  return ru
}

/**
 * One reply value as a candidate line: `undefined` when it is empty or spans several lines.
 * A value carrying an inline newline means the model merged or split source lines; keeping it
 * would either add a chapter line or silently swallow the neighbouring one, so the line is left
 * to the per-line fallback instead.
 */
function candidateLine(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.includes('\n')) return undefined
  return trimmed
}

/**
 * Extracts the `<id>…<translated>` pairs of an `xml` block reply, keyed by the id the reply
 * carries (never by document position, so a reordered entry cannot shift the later lines).
 * Reordering is the only deviation this tolerates: the caller must have passed
 * {@link assertCompleteBlockIdSet} first, because a merged source line makes the model renumber
 * its ids, and a renumbered id k then truthfully points at nothing — it carries source k+1. With
 * the ids checked, missing, duplicated and multi-line entries stay `undefined` so the other lines
 * of a partial reply can still be kept.
 * A reply with no `<id>` at all falls back to document order.
 */
function blockCandidates(reply: string, count: number): Array<string | undefined> {
  const entries = blockReplyEntries(reply)
  const cleaned = cleanTranslation(reply)
  const byId = new Map<number, string>()
  const duplicate = new Set<number>()
  for (const entry of entries) {
    if (byId.has(entry.key)) duplicate.add(entry.key)
    else byId.set(entry.key, entry.value)
  }
  const positional =
    entries.length === 0
      ? [...cleaned.matchAll(/<translated>([\s\S]*?)<\/translated>/g)].map((m) => m[1] ?? '')
      : undefined
  return Array.from({ length: count }, (_, i) => {
    const id = i + 1
    const raw = positional === undefined ? byId.get(id) : positional[i]
    if (raw === undefined || duplicate.has(id)) return undefined
    return candidateLine(raw)
  })
}

/** Ids a block reply carries more than once: `blockCandidates` leaves their lines to the fallback. */
function repeatedBlockIds(reply: string): Set<number> {
  const seen = new Set<number>()
  const repeated = new Set<number>()
  for (const { key } of blockReplyEntries(reply)) {
    if (seen.has(key)) repeated.add(key)
    else seen.add(key)
  }
  return repeated
}

/**
 * Ratio of translated to source length when the translation looks truncated, else `undefined`.
 * Only a source of at least 120 characters can lose content: a short line legitimately shrinks.
 */
export function contentLoss(source: string, translated: string): number | undefined {
  const sourceLength = stripTerms(source).trim().length
  if (sourceLength < 120) return undefined
  const ratio = translated.trim().length / sourceLength
  return ratio < 0.7 ? ratio : undefined
}

/** A per-line re-ask returned a translation that still lost content. */
export class ContentLossError extends Error {
  constructor(
    readonly chapter: number | undefined,
    readonly line: number,
    source: string,
    translated: string,
    readonly ratio: number,
  ) {
    const sourceChars = stripTerms(source).trim().length
    const translatedChars = translated.trim().length
    const where = chapter === undefined ? `line ${line}` : `chapter ${chapter} line ${line}`
    super(
      `${where}: content loss after re-ask (source ${sourceChars} chars, translated ${translatedChars} chars, ratio ${ratio.toFixed(2)})`,
    )
    this.name = 'ContentLossError'
  }
}

interface PassingBlockLines {
  passed: Map<number, string>
  lossy: Set<number>
}

/**
 * Lines of a block reply that are present and pass the single-line parity check. A line that
 * passed parity but lost content is reported as `lossy`, never as `passed`.
 */
function passingBlockLines(block: readonly LineJob[], reply: string): PassingBlockLines {
  const candidates = blockCandidates(reply, block.length)
  const passed = new Map<number, string>()
  const lossy = new Set<number>()
  block.forEach((job, i) => {
    const ru = candidates[i]
    if (ru === undefined) return
    const verdict = lintLineParity(stripTerms(job.text), ru, {
      cyrillicSeverity: 'warn',
      untranslatedSeverity: 'error',
    })
    if (!verdict.ok) return
    if (contentLoss(job.text, ru) !== undefined) lossy.add(job.index)
    else passed.set(job.index, ru)
  })
  return { passed, lossy }
}

/**
 * True when every line the block reply did not deliver carries a repeated id. Such a line has a
 * second translation the reply cannot disambiguate, so a whole-block retry repeats the same
 * defect; the per-line re-ask settles it at one extra call.
 */
function repeatedOnlyShortfall(
  block: readonly LineJob[],
  reply: string,
  passed: ReadonlyMap<number, string>,
  lossy: ReadonlySet<number>,
): boolean {
  const repeated = repeatedBlockIds(reply)
  const undelivered = block
    .map((job, i) => ({ job, id: i + 1 }))
    .filter(({ job }) => !passed.has(job.index) && !lossy.has(job.index))
  return undelivered.length > 0 && undelivered.every(({ id }) => repeated.has(id))
}

/**
 * Translates one block of consecutive lines in `xml` mode. A truncated or empty reply
 * ({@link LlmError}), an unknown failure or a partial reply gets one whole-block retry; a reply
 * whose ids do not fit does not, because the retry repeats the same structural failure. A reply
 * whose only undelivered line carries a repeated id also does not retry: the extra entry is a
 * second translation, not a truncation, so the retry repeats the same defect and the line costs
 * the per-line re-ask alone. A per-line request recovers every line the block still did not
 * return; lines that passed are kept. A line that passed parity but lost content goes straight
 * to the per-line re-ask. An id-set rejection throws {@link BlockIdSetError} from
 * {@link assertCompleteBlockIdSet}: its entries are renumbered and therefore shifted, so none of
 * them may be kept and the whole window goes per-line — `fallbackLines` of the stats line is the
 * visible symptom. A line whose per-line reply also fails parity throws the retryable
 * {@link LineParityError}; one that still loses content throws {@link ContentLossError}.
 */
export async function translateBlock(
  block: readonly LineJob[],
  opts: TranslateLinesOptions,
  stats: TranslateChapterStats,
): Promise<Map<number, string>> {
  const send = opts.askRaw ?? opts.ask
  const prompt = buildTranslationPrompt({
    text: block.map((job) => job.text).join('\n'),
    glossary: opts.glossary,
    summary: opts.summary,
    entities: opts.entities,
    vocabulary: opts.vocabulary,
    priorTerms: opts.priorTerms,
    mode: 'xml',
    chapter: opts.chapter,
    terms: opts.terms,
  })
  const passed = new Map<number, string>()
  const lossy = new Set<number>()
  let lastReply = ''
  const attempt = async () => {
    debugDump(
      opts.chapter,
      'block-prompt',
      `${prompt.systemPrompt}\n\n===== USER =====\n\n${prompt.userPrompt}`,
    )
    const source = block.map((job) => job.text).join('\n')
    const scored = opts.askScored
      ? await opts.askScored(
          prompt.systemPrompt,
          prompt.userPrompt,
          source,
          opts.maxTokens ?? DEFAULT_TRANSLATE_MAX_TOKENS,
        )
      : undefined
    let reply: string
    if (scored) {
      stats.calls += scored.requests
      reply = scored.content
    } else {
      // No scored stage, or every candidate failed: today's single-candidate path.
      stats.calls += 1
      reply = await send(prompt.systemPrompt, prompt.userPrompt)
    }
    debugDump(opts.chapter, 'block-reply', reply)
    lastReply = reply
    // The block reply is raw here (blockCandidates needs it to recover partial replies), so the
    // report is read straight from it — a retry repeats the report, the caller dedupes.
    opts.onTerms?.(parseReportedTerms(reply))
    try {
      assertCompleteBlockIdSet(reply, block.length)
    } catch (err) {
      debugDump(
        opts.chapter,
        'block-id-set-reject',
        `${err instanceof Error ? err.message : String(err)}\n--- reply ---\n${reply}\n`,
      )
      throw err
    }
    debugDump(
      opts.chapter,
      'block-candidates',
      JSON.stringify(
        { block: block.map((job) => job.text), candidates: blockCandidates(reply, block.length) },
        null,
        2,
      ),
    )
    const outcome = passingBlockLines(block, reply)
    for (const [index, ru] of outcome.passed) {
      if (!passed.has(index)) passed.set(index, ru)
    }
    for (const index of outcome.lossy) {
      if (!passed.has(index)) lossy.add(index)
    }
  }
  const attemptOrError = async (): Promise<unknown> => {
    try {
      await attempt()
      return undefined
    } catch (err) {
      return err
    }
  }
  const failure = await attemptOrError()
  if (failure instanceof BlockIdSetError) {
    opts.onBlockRetry?.('skip:block-id-set')
  } else if (failure !== undefined) {
    opts.onBlockRetry?.(failure instanceof LlmError ? 'retry:llm-error' : 'retry:unknown')
    await attemptOrError()
  } else if (
    passed.size + lossy.size < block.length &&
    !repeatedOnlyShortfall(block, lastReply, passed, lossy)
  ) {
    opts.onBlockRetry?.('retry:partial')
    await attemptOrError()
  }
  // Memoise block results under the ordinary per-line key, so a resumed run re-sends nothing.
  for (const job of block) {
    const ru = passed.get(job.index)
    if (ru !== undefined) opts.memo?.set(promptKey(linePrompt(job, opts)), ru)
  }
  for (const job of block) {
    if (passed.has(job.index)) continue
    stats.fallbackLines += 1
    const ru = await translateLine(job, opts, stats)
    const ratio = contentLoss(job.text, ru)
    if (ratio !== undefined) {
      throw new ContentLossError(opts.chapter, job.index + 1, job.text, ru, ratio)
    }
    passed.set(job.index, ru)
  }
  return passed
}
