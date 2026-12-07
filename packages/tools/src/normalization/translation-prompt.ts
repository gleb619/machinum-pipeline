import type { ReportedTerm as CoreReportedTerm } from '@mt/core'
import { z } from 'zod'
import { TERMS_BLOCK_RE, TERMS_OPENER_RE, TERM_ID_RE } from '../constants.js'
import {
  PROMPT_WORK_MODES,
  type PromptWorkMode,
  composePromptBlocks,
  wrapPromptInput,
} from '../core/prompt-blocks.js'
import { type Glossary, type GlossaryTerm, countTerms, stripTerms } from './term-tagger.js'
import { genderFlipsAt, resolveGlossaryAtChapter } from './term-timeline.js'
import type { GenderFlipEntry } from './term-timeline.js'

/**
 * Work mode of a translation unit. Backward-compatible alias of the global
 * {@link PromptWorkMode} (`src/core/prompt-blocks.ts`); new code should use `PromptWorkMode`.
 * - `plain` — raw translated text, 1 line in → 1 line out (default, backward compatible).
 * - `xml` — input lines wrapped as `<result><id>N</id><origin>…</origin></result>`, the model replies with
 *   `<result><id>N</id><translated>…</translated></result>` blocks.
 * - `properties` — input lines wrapped as `N=text`, the model replies with `N=translation` lines.
 */
export type TranslateWorkMode = PromptWorkMode

/** @deprecated Use the global {@link PROMPT_WORK_MODES} (`src/core/prompt-blocks.ts`). */
export const TRANSLATE_WORK_MODES: readonly TranslateWorkMode[] = PROMPT_WORK_MODES

export interface TranslationPromptInput {
  /** EN text of the unit to translate; may carry `<term id="..">..</term>` tags. */
  text: string
  glossary: Glossary
  /** Chapter summary (EN). Context only, never translated. */
  summary?: string
  /** Pre-rendered named-entity block (EN). Context only; empty/absent renders `''`. */
  entities?: string
  /** Pre-rendered recurring-term block. Context only; empty/absent renders `''`. */
  vocabulary?: string
  /** Pre-rendered "terms established in earlier chapters" block (EN → RU). Context only; absent renders `''`. */
  priorTerms?: string
  sourceLang?: string
  targetLang?: string
  /** Extra rules appended to the rule list (e.g. title-specific hints). */
  extraRules?: string[]
  /**
   * Work mode of the unit. Default `'plain'` (current behaviour). The bundled prompt templates
   * `translate.system` / the global `llm.format.<mode>` / `translate.output.<mode>` are rendered
   * and composed; the hand-built composition is kept only as a fallback when a template is
   * missing.
   */
  mode?: TranslateWorkMode
  /**
   * Chapter number of the unit being translated. When set, glossary term state
   * (ru/gender timelines, firstChapter) is resolved at this chapter: later corrections
   * and not-yet-introduced terms stay out of the prompt; active gender flips are
   * announced with their verbatim source evidence.
   */
  chapter?: number
  /**
   * Include the `<terms>[]</terms>` reporting request (the `{{termsBlock}}` slot). When absent,
   * the default comes from {@link translateTermsEnabled} (`MT_TRANSLATE_TERMS`), so a caller that
   * passes nothing still honours the switch. An explicit value overrides the environment.
   */
  terms?: boolean
}

export interface TranslationPrompt {
  systemPrompt: string
  /** The text to translate with `<term>` tags removed. */
  userPrompt: string
  /** Terms the unit uses: its `<term id>` tags, or the occurrence scan when it carries none. */
  usedTerms: GlossaryTerm[]
  /** Subset of `usedTerms` without a `ru` translation yet. */
  untranslatedTerms: GlossaryTerm[]
  /**
   * Locked terms that do NOT occur in `text`; injected into the prompt anyway
   * (empty when no locked terms or all of them occur in `text`).
   */
  lockedTerms: GlossaryTerm[]
}

/** One term reported by the model in a `<terms>` block. Core owns the shape (`ChapterBody.terms`). */
export type ReportedTerm = CoreReportedTerm

const reportedTermSchema = z.object({
  term: z.string().min(1),
  ru: z.string().nullish(),
  type: z.enum(['character', 'place', 'item', 'skill', 'term']).nullish(),
})

function sanitizeReported(raw: unknown): ReportedTerm | null {
  const parsed = reportedTermSchema.safeParse(raw)
  if (!parsed.success) return null
  const term = parsed.data.term.trim()
  if (term === '') return null
  const ru = parsed.data.ru?.trim() ?? ''
  return { term, ru: ru === '' ? null : ru, type: parsed.data.type ?? null }
}

/**
 * Merges reported terms into first-occurrence order, case-insensitively on `term`: a later entry
 * never moves or replaces an earlier one, it only fills a `ru`/`type` the earlier one left `null`.
 * The rule is shared by {@link parseReportedTerms} (blocks of one reply) and the per-chapter
 * accumulation of the translation stage (replies of one chapter).
 */
export function dedupeReportedTerms(reports: readonly ReportedTerm[]): ReportedTerm[] {
  const out: ReportedTerm[] = []
  const positions = new Map<string, number>()
  for (const report of reports) {
    const key = report.term.toLowerCase()
    const at = positions.get(key)
    if (at === undefined) {
      positions.set(key, out.length)
      out.push({ ...report })
      continue
    }
    const kept = out[at]
    if (kept === undefined) continue
    if (kept.ru === null && report.ru !== null) kept.ru = report.ru
    if (kept.type === null && report.type !== null) kept.type = report.type
  }
  return out
}

/**
 * Coerces an unknown list of term reports — the JSON of a reply's `<terms>` block or a chapter-doc
 * `terms:` frontmatter — into valid entries (never throws). Entries that are not objects, carry no
 * `term`, or name an unknown `type` are dropped or normalized exactly like the reply parser does;
 * duplicates are merged with {@link dedupeReportedTerms}.
 */
export function toReportedTerms(value: unknown): ReportedTerm[] {
  if (!Array.isArray(value)) return []
  const reported: ReportedTerm[] = []
  for (const raw of value) {
    const r = sanitizeReported(raw)
    if (r) reported.push(r)
  }
  return dedupeReportedTerms(reported)
}

/**
 * Parses the `<terms>[...]</terms>` JSON block(s) of a model reply (never throws).
 * Invalid entries are dropped, duplicates are removed case-insensitively
 * ({@link dedupeReportedTerms}), missing/empty `ru` and unknown `type` become `null`.
 * Replies without a block — and a block whose JSON never closes — yield `[]`.
 */
export function parseReportedTerms(reply: string): ReportedTerm[] {
  const blocks = [...reply.matchAll(TERMS_BLOCK_RE)].map((m) => m[1] ?? '')
  const reported: ReportedTerm[] = []
  for (const block of blocks) {
    let parsed: unknown
    try {
      parsed = JSON.parse(block)
    } catch {
      continue
    }
    reported.push(...toReportedTerms(parsed))
  }
  return dedupeReportedTerms(reported)
}

/** Ids of all `<term id="..">` tags in a text, first occurrence order, unique. */
export function termIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(TERM_ID_RE)].map((m) => m[1] as string))]
}

/**
 * Ids of the glossary terms a unit uses. A tagged unit reports its `<term id>` tags; an
 * untagged unit (a chapter the tagger never ran on) falls back to the occurrence scan — the
 * same longest-first, code-skipping matching {@link countTerms} uses for the glossary index —
 * so the prompt still injects the terms the unit actually contains.
 */
export function usedTermIds(text: string, glossary: Glossary): string[] {
  const tagged = termIdsIn(text)
  if (tagged.length > 0) return tagged
  return [...countTerms(text, glossary).keys()]
}

/**
 * `{{var}}` placeholders the bundled translate.* templates may use. {@link buildTranslationPrompt}
 * renders every block with this full var set, so a block only needs the vars it actually uses.
 * `termsBlock` is declared here so the prompt linter accepts it, but it is filled from the
 * `MT_TRANSLATE_TERMS` switch rather than from a caller-supplied slot.
 */
export const TRANSLATE_TEMPLATE_VARS = [
  'sourceLang',
  'targetLang',
  'text',
  'glossaryBlock',
  'entityBlock',
  'vocabBlock',
  'priorTermsBlock',
  'summaryBlock',
  'extraRules',
  'termsBlock',
  'lineCount',
  'idRange',
] as const

/** `{{var}}` names accepted by the translate.* templates: the builder vars plus `{{mode}}`. */
export const TRANSLATE_ALLOWED_TEMPLATE_VARS: readonly string[] = [
  ...TRANSLATE_TEMPLATE_VARS,
  'mode',
]

function translateTemplateVars(
  mode: TranslateWorkMode,
  input: TranslationPromptInput,
  from: string,
  to: string,
  glossaryBlock: string,
  summaryBlock: string,
  termsBlock: string,
): Record<string, string> {
  return {
    sourceLang: from,
    targetLang: to,
    text: input.text,
    lineCount: String(input.text.split('\n').length),
    idRange: `1..${input.text.split('\n').length}`,
    glossaryBlock,
    entityBlock: input.entities?.trim() ?? '',
    vocabBlock: input.vocabulary?.trim() ?? '',
    priorTermsBlock: input.priorTerms?.trim() ?? '',
    summaryBlock,
    extraRules: (input.extraRules ?? []).map((r) => `- ${r}`).join('\n'),
    termsBlock,
    mode,
  }
}

/**
 * The `<terms>[...]</terms>` reporting paragraph of the bundled `translate.system` template,
 * verbatim (including its line breaks) for `sourceLang`. This is the block the model spends
 * 24–40 % of its output tokens on and `cleanTranslation` deletes afterwards.
 */
export function translateTermsInstruction(sourceLang: string): string {
  return [
    'After the translated lines, append exactly one <terms>[...]</terms> block: a JSON array of',
    `{"term","ru","type"} objects for ${sourceLang} names or terms in the source that are NOT in the glossary below`,
    '("type" one of character|place|item|skill|term; "ru" = your translation, null when unsure); use [] when there is',
    'nothing to report.',
  ].join('\n')
}

/**
 * `<terms>` request switch (`MT_TRANSLATE_TERMS`): `off` (case-insensitive, surrounding
 * whitespace ignored) disables it. Unset, empty and every unrecognised value mean on, so a typo
 * cannot silently change the product prompt.
 */
export function translateTermsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.MT_TRANSLATE_TERMS?.trim().toLowerCase() !== 'off'
}

/**
 * Wraps the unit text per work mode for the user prompt. Backward-compatible alias of the
 * global {@link wrapPromptInput}; new code should use that.
 * @deprecated Use {@link wrapPromptInput} (`src/core/prompt-blocks.ts`).
 */
export function wrapTranslationInput(text: string, mode: TranslateWorkMode): string {
  return wrapPromptInput(text, mode)
}

/**
 * Resolves the glossary (and active gender flips) at `input.chapter`, when set: term state
 * (ru/gender timelines, firstChapter) is frozen at that chapter for the prompt.
 */
function resolveGlossaryAndFlips(input: TranslationPromptInput): {
  glossary: Glossary
  flips: Map<string, GenderFlipEntry>
} {
  const chapter = input.chapter
  return {
    glossary:
      chapter === undefined ? input.glossary : resolveGlossaryAtChapter(input.glossary, chapter),
    flips:
      chapter === undefined
        ? new Map<string, GenderFlipEntry>()
        : genderFlipsAt(input.glossary, chapter),
  }
}

/** Gender-flip announcement lines for the prompt (empty when no active flip among `terms`). */
function flipNoteLines(terms: GlossaryTerm[], flips: Map<string, GenderFlipEntry>): string[] {
  return terms
    .map((t) => {
      const flip = flips.get(t.id)
      if (!flip) return null
      const genderWord =
        flip.value === 'm' ? 'masculine' : flip.value === 'f' ? 'feminine' : 'neuter'
      const quote = flip.evidence?.quote
        ? `, revealed in chapter ${flip.evidence.chapter}: "${flip.evidence.quote}"`
        : ''
      return `- ${t.term} is ${genderWord} from chapter ${flip.chapter}${quote}; inflect pronouns and adjectives accordingly.`
    })
    .filter((l): l is string => l !== null)
}

/**
 * Builds the system + user prompt for translating one unit (line/paragraph). Only the glossary
 * entries the unit uses are injected: the `<term id>` tags when the unit carries them, else the
 * occurrence scan of the unit text ({@link usedTermIds}); terms with `ru: null` are listed
 * separately with a transliterate-consistently instruction.
 *
 * Locked terms are ALWAYS injected — even when their `<term id>` does not occur in the unit —
 * so the model renders fixed translations (names, terms) exactly as decided by the human.
 *
 * The system prompt is composed from the bundled `translate.system`, the global
 * `llm.format.<mode>` and the `translate.output.<mode>` templates (registered defaults,
 * overridable via the prompt registry); the previous hand-built composition is kept only as a
 * fallback when a template is missing.
 */
export function buildTranslationPrompt(input: TranslationPromptInput): TranslationPrompt {
  const from = input.sourceLang ?? 'English'
  const to = input.targetLang ?? 'Russian'
  const mode = input.mode ?? 'plain'
  const termsEnabled = input.terms ?? translateTermsEnabled()
  const { glossary, flips } = resolveGlossaryAndFlips(input)
  const byId = new Map(glossary.terms.map((t) => [t.id, t]))
  const usedTerms = usedTermIds(input.text, glossary)
    .map((id) => byId.get(id))
    .filter((t): t is GlossaryTerm => t !== undefined)
  const known = usedTerms.filter((t) => t.ru !== null && t.ru.trim() !== '')
  const untranslatedTerms = usedTerms.filter((t) => t.ru === null || t.ru.trim() === '')
  const usedIds = new Set(usedTerms.map((t) => t.id))
  const lockedTerms = glossary.terms.filter((t) => t.locked === true && !usedIds.has(t.id))
  const lockedKnown = lockedTerms.filter((t) => t.ru !== null && t.ru.trim() !== '')
  const lockedUntranslated = lockedTerms.filter((t) => t.ru === null || t.ru.trim() === '')

  const glossaryParts: string[] = []
  if (known.length > 0 || lockedKnown.length > 0) {
    glossaryParts.push(
      'Glossary (translate these terms exactly as given, never alter them):',
      ...known.map((t) => `${t.term} = ${t.ru}`),
      ...lockedKnown.map((t) => `${t.term} = ${t.ru}`),
    )
  }
  if (untranslatedTerms.length > 0 || lockedUntranslated.length > 0) {
    glossaryParts.push(
      `No ${to} translation yet for these terms: transliterate them consistently, the same way every time:`,
      ...untranslatedTerms.map((t) => t.term),
      ...lockedUntranslated.map((t) => t.term),
    )
  }
  const flipNotes = flipNoteLines([...known, ...lockedKnown], flips)
  if (flipNotes.length > 0) {
    glossaryParts.push('Gender notes for this chapter:', ...flipNotes)
  }
  const glossaryBlock = glossaryParts.join('\n')
  const summaryBlock = input.summary?.trim()
    ? `Chapter summary (context only, do not translate or repeat it):\n${input.summary.trim()}`
    : ''

  const termsBlock = termsEnabled ? translateTermsInstruction(from) : ''
  const vars = translateTemplateVars(mode, input, from, to, glossaryBlock, summaryBlock, termsBlock)
  const composed = composePromptBlocks('translate', mode, vars)
  const rawPrompt = composed.complete
    ? composed.systemPrompt
    : buildHandBuiltSystemPrompt(input, from, to, termsEnabled)
  const systemPrompt = termsEnabled ? rawPrompt : dropEmptyTermsSlot(rawPrompt, summaryBlock)
  return {
    systemPrompt,
    userPrompt: wrapPromptInput(stripTerms(input.text), mode),
    usedTerms,
    untranslatedTerms,
    lockedTerms,
  }
}

/**
 * Removes the blank-line separator the empty `{{termsBlock}}` slot leaves behind. The template
 * has `{{termsBlock}}\n\n{{summaryBlock}}`, so the separator to drop is the `\n\n` directly
 * before the summary block; blank runs produced by other empty slots are today's behaviour and
 * stay untouched. With no summary the leftover separator is trailing whitespace.
 */
function dropEmptyTermsSlot(prompt: string, summaryBlock: string): string {
  if (summaryBlock === '') return prompt.trimEnd()
  const at = prompt.lastIndexOf(`\n\n${summaryBlock}`)
  return at < 0 ? prompt : `${prompt.slice(0, at)}${prompt.slice(at + 2)}`
}

/** Previous hand-built system prompt; used only when a bundled translate.* template is missing. */
function buildHandBuiltSystemPrompt(
  input: TranslationPromptInput,
  from: string,
  to: string,
  termsEnabled: boolean,
): string {
  const { glossary, flips } = resolveGlossaryAndFlips(input)
  const byId = new Map(glossary.terms.map((t) => [t.id, t]))
  const usedTerms = usedTermIds(input.text, glossary)
    .map((id) => byId.get(id))
    .filter((t): t is GlossaryTerm => t !== undefined)
  const known = usedTerms.filter((t) => t.ru !== null && t.ru.trim() !== '')
  const untranslatedTerms = usedTerms.filter((t) => t.ru === null || t.ru.trim() === '')
  const usedIds = new Set(usedTerms.map((t) => t.id))
  const lockedTerms = glossary.terms.filter((t) => t.locked === true && !usedIds.has(t.id))
  const lockedKnown = lockedTerms.filter((t) => t.ru !== null && t.ru.trim() !== '')
  const lockedUntranslated = lockedTerms.filter((t) => t.ru === null || t.ru.trim() === '')

  const parts = [
    `You are a professional literary translator. Translate the user text from ${from} to ${to}.`,
    'Rules:',
    `- Output exactly one translated line per input line; do not add, merge or drop lines${
      termsEnabled
        ? ' (the single trailing <terms> block below is metadata, not a translation line)'
        : ''
    }.`,
    '- Never split a long line into several lines: keep each input line as ONE output line.',
    '- Keep [bracketed] system messages bracketed.',
    '- Output only the translation: no notes, no quotes around it, no explanations, no <think> blocks.',
    ...(input.extraRules ?? []).map((r) => `- ${r}`),
  ]
  if (input.entities?.trim()) parts.push(input.entities.trim())
  if (input.vocabulary?.trim()) parts.push(input.vocabulary.trim())
  if (input.priorTerms?.trim()) parts.push(input.priorTerms.trim())
  if (termsEnabled) {
    parts.push(
      'After the translated lines, append exactly one <terms>[...]</terms> block: a JSON array of ' +
        `{"term","ru","type"} objects for English names or terms in the source that are NOT in the ` +
        `glossary below ("type" one of character|place|item|skill|term; "ru" = your translation, ` +
        'null when unsure); use [] when there is nothing to report.',
    )
  }
  if (input.summary?.trim()) {
    parts.push(
      'Chapter summary (context only, do not translate or repeat it):',
      input.summary.trim(),
    )
  }
  if (known.length > 0 || lockedKnown.length > 0) {
    parts.push(
      'Glossary (translate these terms exactly as given, never alter them):',
      ...known.map((t) => `${t.term} = ${t.ru}`),
      ...lockedKnown.map((t) => `${t.term} = ${t.ru}`),
    )
  }
  if (untranslatedTerms.length > 0 || lockedUntranslated.length > 0) {
    parts.push(
      `No ${to} translation yet for these terms: transliterate them consistently, the same way every time:`,
      ...untranslatedTerms.map((t) => t.term),
      ...lockedUntranslated.map((t) => t.term),
    )
  }
  const flipNotes = flipNoteLines([...known, ...lockedKnown], flips)
  if (flipNotes.length > 0) {
    parts.push('Gender notes for this chapter:', ...flipNotes)
  }
  return parts.join('\n')
}

/** Index past the whitespace run that starts at `from`. */
function skipSpace(text: string, from: number): number {
  let i = from
  while (i < text.length && /\s/.test(text[i] as string)) i++
  return i
}

/**
 * Index just past the JSON value that starts at `from`, or `-1` when the value is absent or
 * never closes (a reply cut off in the middle of its report). Brackets inside string literals
 * are skipped, so a reported term such as `"[Iron Keep]"` does not end the scan early.
 */
function jsonValueEnd(text: string, from: number): number {
  const open = text[from]
  if (open !== '[' && open !== '{') return -1
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = from; i < text.length; i++) {
    const ch = text[i] as string
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
    } else if (ch === '"') inString = true
    else if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') {
      depth--
      if (depth <= 0) return i + 1
    }
  }
  return -1
}

/** Line-break run at the end of `text`: how many breaks and where the run starts. */
function trailingBreaks(text: string): { count: number; at: number } {
  let i = text.length
  let count = 0
  while (i > 0) {
    if (text[i - 1] === '\n') {
      i--
      if (i > 0 && text[i - 1] === '\r') i--
    } else if (text[i - 1] === '\r') {
      i--
    } else break
    count++
  }
  return { count, at: i }
}

/** Line-break run at the start of `text`: how many breaks and where the run ends. */
function leadingBreaks(text: string): { count: number; at: number } {
  let i = 0
  let count = 0
  while (i < text.length) {
    if (text[i] === '\r' && text[i + 1] === '\n') i += 2
    else if (text[i] === '\r' || text[i] === '\n') i++
    else break
    count++
  }
  return { count, at: i }
}

/**
 * Joins the text around a removed metadata block. Line-break runs of both sides merge into the
 * longer one instead of adding the block's own gap, and an inline block leaves a single space:
 * line positions are what the line-parity linter compares, so the cut must not shift them.
 */
function joinAroundCut(before: string, after: string): string {
  const pre = before.replace(/[ \t]+$/, '')
  const rest = after.replace(/^[ \t]+/, '')
  const own = trailingBreaks(pre)
  const other = leadingBreaks(rest)
  if (own.count > 0 || other.count > 0) {
    const gap = '\n'.repeat(Math.max(own.count, other.count))
    return `${pre.slice(0, own.at)}${gap}${rest.slice(other.at)}`
  }
  if (pre === '' || rest === '') return pre + rest
  return `${pre} ${rest}`
}

/** `[from, to)` span of a reply that is metadata rather than translated text. */
interface TermsCut {
  from: number
  to: number
}

/**
 * Cuts `<terms>` report blocks that were never closed. A block is bounded by the JSON value that
 * follows its opener, so a model that forgets `</terms>` and then keeps translating does not take
 * the rest of the chapter down with it (T251). Only a report whose JSON itself never closes — the
 * reply hit its token limit inside the metadata — is cut to EOF, and only when the opener starts a
 * line, so prose that merely mentions the markup survives.
 */
function dropOrphanTerms(text: string): string {
  const cuts: TermsCut[] = []
  let covered = 0
  for (const match of text.matchAll(TERMS_OPENER_RE)) {
    const start = match.index ?? 0
    if (start < covered) continue
    const end = jsonValueEnd(text, skipSpace(text, start + (match[0] as string).length))
    if (end < 0) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1
      // A truncated report swallows the rest of the reply; the same markup mentioned inside a
      // line is prose and stays.
      if (/^\s*$/.test(text.slice(lineStart, start))) {
        cuts.push({ from: lineStart, to: text.length })
        break
      }
      continue
    }
    cuts.push({ from: start, to: end })
    covered = end
  }
  let out = text
  // Right to left: the later cuts are already spliced out, so the earlier offsets stay valid.
  for (const cut of [...cuts].reverse())
    out = joinAroundCut(out.slice(0, cut.from), out.slice(cut.to))
  return out
}

/** Removes reasoning blocks, `<terms>` report blocks and `<term>` tags from a model reply. */
export function cleanTranslation(reply: string): string {
  // Models routinely open the report block and forget `</terms>`; a strict pair matcher then
  // leaves the JSON in the chapter text (seen on chapter 1: five lines). An unterminated
  // opener is metadata by definition, so drop it — bounded by its own JSON value, never by
  // EOF, because the reply may continue with translated lines after the block.
  // An orphan `</think>` is the chat template leaking its opener; drop a leading reasoning
  // prefix up to the first closer and an unterminated `<think…>` tail as well.
  return stripTerms(
    dropOrphanTerms(
      reply
        .replace(/<think[\s\S]*?<\/think>/gi, '')
        .replace(/^\s*[\s\S]*?<\/think>(?=\s*\S)/i, '')
        .replace(/\s*<\/think>\s*$/i, '')
        .replace(/<think[\s\S]*$/i, '')
        .replace(TERMS_BLOCK_RE, ''),
    ),
  ).trim()
}

/** Joins a multi-line reply of a single-line unit into one line (models like to split long lines). */
export function joinReplyLines(reply: string): string {
  return reply
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .join(' ')
}
