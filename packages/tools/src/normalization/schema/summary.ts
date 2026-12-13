import { category, defineTool, itemArg, tool, variableArg } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import {
  DEFAULT_CHUNK_CONCURRENCY,
  DEFAULT_NOTE_COUNT,
  MIN_TERMS_FOR_COVERAGE,
  MIN_TERM_COVERAGE,
  SUMMARY_MIN_BODY_WORDS,
  SUMMARY_OUTPUT_RESERVE,
} from '@mt/core'
import { NOTE_LINE, SUMMARY_BULLET_LINE, SUMMARY_OUTPUT_BLOCK } from '../../constants.js'
import { loadBundledPrompt } from '../../core/bundled-prompts.js'
import type { ChunkMode, ChunkModeOptions } from '../../core/chunk-processor.js'
import { composePromptBlocks } from '../../core/prompt-blocks.js'
import { resolveTunedNum } from '../../resolve-constants.js'
import { splitSentences } from '../heuristic-summary.js'
import {
  chapterVars,
  countWords,
  frequentTerms,
  renderPrompt,
  roundTripIssue,
  stripCodeFence,
} from './doc.js'
import type { ChapterSource } from './doc.js'
import { runExtractor } from './extractor.js'
import type { ExtractorRun, ExtractorSpec } from './extractor.js'
import type { PromptValidation, SchemaDocLlmOptions } from './llm.js'

export const SUMMARY_SYSTEM_PROMPT =
  'You are a technical editor. Summarise the chapter you are given as one flowing paragraph of ' +
  '3 to 6 sentences. Reply with the summary text only: no headings, no bullet lists, no markdown ' +
  'sections, no preamble.'

export const SUMMARY_USER_PROMPT = 'Summarise this chapter.\n\n# {{title}}\n\n{{body}}'

/** Output contract of the notes tool in `notesFormat: 'json'`: the object `validateNotesJson` accepts. */
export const SUMMARY_OUTPUT_JSON_BLOCK = 'summary.output.json'

/**
 * Default system prompt of the summary family: the bundled `summary.system` block + the global
 * `llm.format.plain` input block + an output contract from `packages/tools/prompts/*.md`
 * (`summary.output.brief` by default). Falls back to the legacy inline
 * {@link SUMMARY_SYSTEM_PROMPT} when a block template is missing.
 */
export function defaultSummarySystemPrompt(output = SUMMARY_OUTPUT_BLOCK): string {
  const composed = composePromptBlocks('summary', 'plain', {}, { output })
  return composed.complete ? composed.systemPrompt : SUMMARY_SYSTEM_PROMPT
}

export { DEFAULT_NOTE_COUNT, MIN_TERM_COVERAGE, MIN_TERMS_FOR_COVERAGE }

/** How a summary tool treats text larger than the model budget. */
export type SummaryChunkMode = ChunkMode
/** The chunk options every summary tool accepts. */
export type SummaryChunkOptions = ChunkModeOptions

/**
 * The reply as the `summary` variable stores it: a plain paragraph. The default prompt asks
 * for a `- ` bullet list, which mdshape's `section('Summary').paragraph()` rejects, so a pure
 * bullet list is detected (every non-empty line a `- ` bullet, optionally fenced) and its
 * items are joined into one paragraph. Any other shape is returned untouched and goes through
 * the schema-doc round-trip, which rejects it.
 */
function normalizeSummaryReply(content: string): string {
  const lines = stripCodeFence(content)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length === 0 || !lines.every((line) => SUMMARY_BULLET_LINE.test(line))) {
    return content
  }
  return lines.map((line) => line.replace(/^-\s+/, '').trim()).join(' ')
}

/** Parse and coverage gate of a summary reply (shared with the scored-candidate core). */
export function validateSummary(raw: string, source: ChapterSource): PromptValidation<string> {
  const content = normalizeSummaryReply(raw)
  const parseIssue = roundTripIssue(
    { ...source.doc, summary: content },
    (doc) => doc.summary,
    'summary',
  )
  if (parseIssue) {
    return { ok: false, reason: parseIssue }
  }

  const terms = frequentTerms(source.body)
  if (terms.length >= MIN_TERMS_FOR_COVERAGE) {
    const lowered = content.toLowerCase()
    const missing = terms.filter((term) => !lowered.includes(term))
    const required = Math.ceil(terms.length * MIN_TERM_COVERAGE)
    if (missing.length > terms.length - required) {
      return {
        ok: false,
        reason:
          `the summary omits ${missing.length} of ${terms.length} key chapter terms - you forgot: ` +
          `${missing.slice(0, 8).join(', ')}`,
      }
    }
  }

  const bodyWords = countWords(source.body)
  if (bodyWords >= SUMMARY_MIN_BODY_WORDS && countWords(content) > bodyWords) {
    return { ok: false, reason: 'the summary is longer than the chapter it summarises' }
  }

  return { ok: true, value: content }
}

/**
 * The budget of the summary family: the system prompt as composed and the user prompt
 * without a body - the body is the text that gets chunked, not part of the overhead.
 */
function summaryBudgetPrompts<S>(
  run: ExtractorRun<S>,
  resolved: SchemaDocLlmOptions,
): readonly string[] {
  return [
    resolved.systemPrompt ?? defaultSummarySystemPrompt(),
    renderPrompt(resolved.userPrompt ?? SUMMARY_USER_PROMPT, {
      ...chapterVars(run.source),
      body: '',
    }),
  ]
}

/** The summary family shares the tuned chunk concurrency. */
function summaryConcurrency(env: Exchange<string>, ctx: ToolContext): number | undefined {
  return resolveTunedNum('DEFAULT_CHUNK_CONCURRENCY', DEFAULT_CHUNK_CONCURRENCY, env, ctx)
}

/**
 * The summary tool: one flowing paragraph per chapter. The default prompt asks for a `- `
 * bullet list, so {@link validateSummary} joins a pure bullet reply into that paragraph; the
 * chunk modes split the body and join the per-chunk summaries; the loop guard falls back to
 * the chapter body when the reply is neither a paragraph nor a bullet list.
 */
// constants-allow: typed with a module-local type
const SUMMARY_SPEC: ExtractorSpec<string> = {
  key: 'summary',
  defaults: () => ({
    systemPrompt: defaultSummarySystemPrompt(),
    userPrompt: SUMMARY_USER_PROMPT,
  }),
  validate: (content, run) => validateSummary(content, run.source),
  fallback: (run) => run.source.body,
  merge: (values) => values.join('\n\n'),
  orderedChunkOutcomes: true,
  empty: '',
  defaultOutputReserve: SUMMARY_OUTPUT_RESERVE,
  budgetPrompts: summaryBudgetPrompts,
  concurrency: summaryConcurrency,
}

/**
 * Builds the LLM-backed summary tool.
 *
 * Options (`model`, `temperature`, `maxTokens`, `systemPrompt`, `userPrompt`,
 * `maxAttempts`, `routerUrl`) can also be overridden per envelope through
 * variable `schemaDocLlm` or variables `summaryPrompt` / `summarySystemPrompt`.
 * When the loop guard is exhausted the schema-doc `## Summary` text is used, so a
 * missing or failing router never fails the run.
 */
export function createSummaryTool(options?: SchemaDocLlmOptions & SummaryChunkOptions) {
  const {
    chunkMode = 'shrink',
    outputReserve,
    reserve,
    splitUnit,
    chunkConcurrency,
    ...llmOptions
  } = options ?? {}

  return defineTool<string, string>({
    name: 'summary',
    version: '1.2.1',
    description:
      'Summarises the chapter with an LLM through the OpenRouter proxy (configurable prompts, ' +
      'loop-guarded retries, deterministic schema-doc parse as fallback). The default system ' +
      'prompt is composed from the bundled summary.* blocks (plain input + brief bullet-list ' +
      'output); a pure bullet reply is joined into the stored paragraph. Supports shrink/chunk/auto ' +
      'modes. Stores variable `summary`.',
    annotations: [
      tool('TL034', {
        name: 'summary',
        description: 'Summarizes a chapter with loop-guarded LLM retries.',
        refs: [],
      }),
      category(['extractor', 'llm']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'chapter markdown or schema-doc to summarise',
      }),
      variableArg({
        name: 'schemaDocLlm',
        type: 'object',
        description: 'LLM overrides (model, temperature, maxTokens, maxAttempts, routerUrl)',
      }),
      variableArg({
        name: 'summaryPrompt',
        type: 'string',
        description: 'user prompt template override with `{{title}}` / `{{body}}` placeholders',
      }),
      variableArg({
        name: 'summarySystemPrompt',
        type: 'string',
        description: 'system prompt template override',
      }),
      variableArg({
        name: 'constants',
        type: 'object',
        description: 'tunable overrides such as `DEFAULT_CHUNK_CONCURRENCY` used when chunking',
      }),
      variableArg({
        name: 'summary',
        type: 'string',
        direction: 'out',
        description: 'chapter summary paragraph set as an output variable',
      }),
      variableArg({
        name: 'summaryLlm',
        type: 'object',
        direction: 'out',
        description: 'LLM attempt metadata (attempts, tokens, model, fallbackUsed)',
      }),
      variableArg({
        name: 'summaryByItem',
        type: 'array',
        direction: 'out',
        description: 'per-item summaries set as an output variable when the envelope has items',
      }),
      variableArg({
        name: 'summaryChunks',
        type: 'array',
        direction: 'out',
        description: 'chunk records set as an output variable when the input was chunked',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      return runExtractor(SUMMARY_SPEC, env, ctx, llmOptions, {
        chunkMode,
        outputReserve,
        reserve,
        splitUnit,
        chunkConcurrency,
      })
    },
  })
}

/** Summary tool with the default prompts and model. */
export const summaryTool = createSummaryTool()

// ---------------------------------------------------------------------------
// Summary notes (bundled prompts)
// ---------------------------------------------------------------------------

export interface NotesSummaryOptions extends SchemaDocLlmOptions {
  /** Number of summary notes to ask for (and to keep at most). Default: 10. */
  count?: number
  /**
   * Reply shape requested from the model. `'bullets'` (default) parses a plain `- ` list;
   * `'json'` requests a strict `{ notes: string[] }` schema and guards each element.
   */
  notesFormat?: 'bullets' | 'json'
}

/** Longest accepted element of a JSON notes reply. */
export const NOTES_ELEMENT_MAX_CHARS = 320

// constants-allow: schema name of this reply format only
const NOTES_SCHEMA_NAME = 'summary_notes'

/** Several fused notes carry the literal `.,` separator between them. */
// constants-allow: guard pattern of this reply format only
const NOTES_FUSION = /\.\s*,/

/** The bullet-note prompts ported from machinum-llm `SummarySystem.ST` / `Summary.ST`. */
// constants-allow: typed with a module-local type
const NOTES_DEFAULTS: SchemaDocLlmOptions = {
  userPrompt: loadBundledPrompt('summary.user'),
}

/**
 * Strict notes validator: the answer may be fenced, but every non-empty line inside it must
 * be a `- ` bullet. Fewer notes than requested are accepted - a short chapter has fewer facts.
 */
function validateNotes(content: string): PromptValidation<string[]> {
  const lines = stripCodeFence(content)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  if (lines.length === 0) {
    return { ok: false, reason: 'the answer contains no `- ` summary notes' }
  }
  const offending = lines.find((line) => !NOTE_LINE.test(line))
  if (offending !== undefined) {
    return {
      ok: false,
      reason: `every line must be a '- ' bullet, got: ${offending.slice(0, 60)}`,
    }
  }
  return { ok: true, value: lines.map((line) => line.slice(1).trim()) }
}

/** Strict JSON-schema contract of the json notes format: exactly `count` strings. */
export function notesJsonSchema(count: number): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      notes: {
        type: 'array',
        items: { type: 'string' },
        minItems: count,
        maxItems: count,
      },
    },
    required: ['notes'],
    additionalProperties: false,
  }
}

/**
 * Guards a JSON notes reply: exactly `count` non-empty strings, none fused with the `.,`
 * separator and none longer than {@link NOTES_ELEMENT_MAX_CHARS}. A rejection names the reason
 * so the retry feedback can fix it.
 */
export function validateNotesJson(content: string, count: number): PromptValidation<string[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(stripCodeFence(content))
  } catch {
    return { ok: false, reason: 'the answer is not valid JSON' }
  }
  const notes = parsed && typeof parsed === 'object' && 'notes' in parsed ? parsed.notes : undefined
  if (!Array.isArray(notes)) {
    return { ok: false, reason: 'the answer has no `notes` array' }
  }
  if (notes.length !== count) {
    return { ok: false, reason: `expected ${count} notes, got ${notes.length}` }
  }
  const cleaned: string[] = []
  for (let index = 0; index < notes.length; index++) {
    const note: unknown = notes[index]
    if (typeof note !== 'string' || note.trim() === '') {
      return { ok: false, reason: `note ${index + 1} is not a non-empty string` }
    }
    const trimmed = note.trim()
    if (NOTES_FUSION.test(trimmed)) {
      return { ok: false, reason: `note ${index + 1} fuses several notes with the '.,' separator` }
    }
    if (trimmed.length > NOTES_ELEMENT_MAX_CHARS) {
      return {
        ok: false,
        reason:
          `note ${index + 1} is ${trimmed.length} characters, over the ` +
          `${NOTES_ELEMENT_MAX_CHARS}-character limit`,
      }
    }
    cleaned.push(trimmed)
  }
  return { ok: true, value: cleaned }
}

/** Offline fallback: the lead sentences of the chapter, one note each. */
function heuristicNotes(body: string, count: number): string[] {
  return splitSentences(body)
    .slice(0, count)
    .map((sentence) => sentence.replace(/\s+/g, ' '))
}

/** Renders notes back into the plain-text bullet block the prompts demand. */
export function renderSummaryNotes(notes: string[]): string {
  return notes.map((note) => `- ${note}`).join('\n')
}

function mergeNotes(noteLists: readonly string[][], targetCount: number): string[] {
  const seen = new Set<string>()
  const merged: string[] = []
  for (const list of noteLists) {
    for (const note of list) {
      const key = note.toLowerCase().replace(/\s+/g, ' ').trim()
      if (!key || seen.has(key)) continue
      seen.add(key)
      merged.push(note)
    }
  }
  return merged.slice(0, targetCount)
}

/** Per-invoke state: how many notes the tool asks for. */
interface NotesState {
  count: number
}

/** The notes tool: `count` plain-text `- ` notes instead of one flowing paragraph. */
function createNotesSpec(
  noteCount: number,
  notesFormat: 'bullets' | 'json',
): ExtractorSpec<string[], NotesState> {
  const json = notesFormat === 'json'
  return {
    key: 'summaryNotes',
    defaults: () => ({
      systemPrompt: defaultSummarySystemPrompt(
        json ? SUMMARY_OUTPUT_JSON_BLOCK : 'summary.output.bullets',
      ),
      ...NOTES_DEFAULTS,
      ...(json
        ? {
            responseSchema: notesJsonSchema(noteCount),
            responseSchemaName: NOTES_SCHEMA_NAME,
          }
        : {}),
    }),
    createState: () => ({ count: noteCount }),
    vars: (run) => ({ count: run.state.count, text: run.source.body }),
    validate: (content, run) =>
      json ? validateNotesJson(content, run.state.count) : validateNotes(content),
    fallback: (run) => heuristicNotes(run.source.body, run.state.count),
    merge: (values, run) => mergeNotes(values, run.state.count),
    postProcess: (value, run) => value.slice(0, run.state.count),
    extraVariables: (values) => {
      const notes = values[0] ?? []
      return notes.length > 0 ? { summary: renderSummaryNotes(notes) } : {}
    },
    empty: [],
    defaultOutputReserve: SUMMARY_OUTPUT_RESERVE,
    budgetPrompts: summaryBudgetPrompts,
    concurrency: summaryConcurrency,
    tolerateUnreadable: [],
  }
}

/**
 * Builds the LLM-backed "summary notes" tool: `count` plain-text `- ` notes instead of one
 * flowing paragraph. The system prompt is composed from the bundled `summary.system`, the global
 * `llm.format.plain` and the `summary.output.bullets` blocks; the user prompt is the bundled
 * `summary.user` (`packages/tools/prompts/*.md`, compiled into the package).
 *
 * Same option surface as `createSummaryTool` plus `count`; prompts stay overridable through
 * variable `schemaDocLlm` or variables `summaryNotesPrompt` / `summaryNotesSystemPrompt`. When the
 * loop guard is exhausted the chapter's lead sentences are used, so a failing router never
 * fails the run. Writes variables `summaryNotes` (dash stripped) and `summary` (bullet block).
 */
export function createNotesSummaryTool(options?: NotesSummaryOptions & SummaryChunkOptions) {
  const {
    count = DEFAULT_NOTE_COUNT,
    notesFormat = 'bullets',
    chunkMode = 'shrink',
    outputReserve,
    reserve,
    splitUnit,
    chunkConcurrency,
    ...llmOptions
  } = options ?? {}
  const noteCount = Math.max(1, Math.floor(count))
  const spec = createNotesSpec(noteCount, notesFormat)

  return defineTool<string, string>({
    name: 'summary-notes',
    version: '1.1.0',
    description:
      'Extracts `count` plain-text summary notes (`- ` bullets) from the chapter with an LLM ' +
      'through the OpenRouter proxy. The system prompt is composed from the bundled summary.* ' +
      'blocks (plain input + bullet-list output); the user prompt is the bundled `summary.user`. ' +
      'Loop-guarded retries fall back to the chapter lead sentences. Supports chunk modes. Stores ' +
      'variables `summaryNotes` and `summary`.',
    annotations: [
      tool('TL221', {
        name: 'summary-notes',
        description: 'Extracts bullet summary notes with loop-guarded LLM retries.',
        refs: [],
        meta: { alsoCovers: ['TL034'] },
      }),
      category(['extractor', 'llm']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'chapter markdown or schema-doc to extract summary notes from',
      }),
      variableArg({
        name: 'schemaDocLlm',
        type: 'object',
        description: 'LLM overrides (model, temperature, maxTokens, maxAttempts, routerUrl)',
      }),
      variableArg({
        name: 'summaryNotesPrompt',
        type: 'string',
        description: 'user prompt template override with `{{title}}` / `{{body}}` placeholders',
      }),
      variableArg({
        name: 'summaryNotesSystemPrompt',
        type: 'string',
        description: 'system prompt template override',
      }),
      variableArg({
        name: 'constants',
        type: 'object',
        description: 'tunable overrides such as `DEFAULT_CHUNK_CONCURRENCY` used when chunking',
      }),
      variableArg({
        name: 'summaryNotes',
        type: 'array',
        direction: 'out',
        description: 'dash-stripped summary notes set as an output variable',
      }),
      variableArg({
        name: 'summary',
        type: 'string',
        direction: 'out',
        description: 'the notes rendered as a `- ` bullet block set as an output variable',
      }),
      variableArg({
        name: 'summaryNotesLlm',
        type: 'object',
        direction: 'out',
        description: 'LLM attempt metadata (attempts, tokens, model, fallbackUsed)',
      }),
      variableArg({
        name: 'summaryNotesByItem',
        type: 'array',
        direction: 'out',
        description: 'per-item notes set as an output variable when the envelope has items',
      }),
      variableArg({
        name: 'summaryNotesChunks',
        type: 'array',
        direction: 'out',
        description: 'chunk records set as an output variable when the input was chunked',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      return runExtractor(spec, env, ctx, llmOptions, {
        chunkMode,
        outputReserve,
        reserve,
        splitUnit,
        chunkConcurrency,
      })
    },
  })
}

/** Summary notes tool with the bundled prompts and default note count. */
export const notesSummaryTool = createNotesSummaryTool()
