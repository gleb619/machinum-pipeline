import {
  Chapter,
  annotate,
  category,
  chapterTree as createChapterTree,
  defineComposableTool,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  metaArg,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type {
  ChapterBody,
  ChapterNode,
  DomainTreeOptions,
  Exchange,
  ReportedTerm,
  ToolContext,
} from '@mt/core'
import matter from 'gray-matter'

import { DOC_BOOK_ID, DOC_CHAPTER_ID } from '../constants.js'
import { VAR_MD_OUTPUTS, appendMdOutput } from '../core/md-outputs.js'
import { toolStageChain } from '../core/stage-chain.js'
import { toReportedTerms } from '../normalization/translation-prompt.js'
import { serializeFrontmatter } from './chapter-doc-frontmatter.js'
import { ChapterMetadata } from './chapter-metadata.js'
import { withDeclaredArgs } from './composable-args.js'
import { formatString } from './md-formatter.js'
import type { ChapterDocWarning } from './schema-doc.js'

export type { ChapterDocWarning } from './schema-doc.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Chapter document: frontmatter (`number` / `series` / `warnings` / `meta`) plus the
 * domain {@link Chapter} carrying title + markdown body.
 */
export interface ChapterDoc {
  /** Chapter number from frontmatter; `undefined` when absent or non-numeric (0 is kept). */
  number: number | undefined
  series?: string
  warnings: ChapterDocWarning[]
  /** Extra frontmatter keys beyond `number` / `series` / `warnings` / `terms`. */
  meta?: Record<string, unknown>
  /** Content: `chapter.title` is the H1, `chapter.content` the markdown body. */
  chapter: Chapter
}

/** Body content accepted by tools: markdown, domain chapter, or tree/body view. */
export type ChapterBodyInput = string | Chapter | ChapterNode | ChapterBody

/** Chapter docs have no chunk layer: the whole body is a single chunk so `---` lines stay plain lines. */
function chapterDocChunks(text: string): string[] {
  return text.trim().length > 0 ? [text] : []
}

/**
 * Single body normalization point: raw markdown (leading `# title` stripped), domain
 * `Chapter`, tree node or {@link ChapterBody} -> markdown body text.
 */
export function toChapterBody(input: ChapterBodyInput | null | undefined): string {
  if (input === null || input === undefined) return ''

  if (typeof input === 'string') {
    let text = input
    if (text.startsWith('# ')) {
      const newlineIdx = text.indexOf('\n')
      text = newlineIdx >= 0 ? text.slice(newlineIdx + 1) : ''
    }
    return text.trim()
  }

  if (input instanceof Chapter) return input.content
  if ('content' in input && typeof input.content === 'function') return input.content().value()
  if ('body' in input && typeof input.body === 'string') return input.body
  return ''
}

/**
 * Reported terms carried by a body input: a domain {@link Chapter}'s own, a {@link ChapterBody}
 * view's `terms()`, or none for plain markdown. Mirrors the duck-typing of {@link toChapterBody};
 * the values are normalized, so a hand-built view cannot smuggle a malformed entry in.
 */
export function termsOfBody(input: ChapterBodyInput | null | undefined): ReportedTerm[] {
  if (typeof input !== 'object' || input === null) return []
  if (input instanceof Chapter) return input.terms
  const holder = input as { terms?: unknown }
  // Called on the input, never detached: a `ChapterBody` view reads its own private chapter.
  if (typeof holder.terms === 'function') {
    return toReportedTerms((holder.terms as () => unknown).call(input))
  }
  return toReportedTerms(holder.terms)
}

/**
 * `ChapterDoc` with fluent {@link metadata} (frontmatter) and {@link chapterTree}
 * (title + body) handles. Content lives in one internal {@link ChapterNode}: tree
 * mutations (`line.text`, `setText`, `insertLine`, ...) are reflected in the
 * {@link chapter} snapshot and in `writeChapterDoc` output. Methods live on the
 * prototype / `#`-private fields so the enumerable shape stays identical to a
 * plain `ChapterDoc` (existing `toEqual`/spread sites keep working).
 */
export class ChapterDocNode implements ChapterDoc {
  number: number | undefined
  series?: string
  warnings: ChapterDocWarning[]
  meta?: Record<string, unknown>
  declare chapter: Chapter

  #treeOptions: DomainTreeOptions
  #tree: ChapterNode

  constructor(init: ChapterDoc) {
    this.number = init.number
    this.series = init.series
    this.warnings = init.warnings
    if (init.meta && Object.keys(init.meta).length > 0) {
      this.meta = { ...init.meta }
    }
    this.#treeOptions = { splitChunks: chapterDocChunks }
    this.#tree = createChapterTree(init.chapter, this.#treeOptions)
    Object.defineProperty(this, 'chapter', {
      enumerable: true,
      configurable: true,
      get: () => this.#tree.toChapter(),
      set: (value: Chapter) => {
        this.#tree = createChapterTree(value, this.#treeOptions)
      },
    })
  }

  metadata(): ChapterMetadata {
    return new ChapterMetadata(this)
  }

  /**
   * Mutable {@link ChapterNode} view over title + body. Mutations are written
   * through to this doc. Pass `opts` (e.g. `tokenize`) to rebuild the view with
   * extra {@link DomainTreeOptions}; current content is preserved.
   */
  chapterTree(opts: DomainTreeOptions = {}): ChapterNode {
    if (Object.keys(opts).length > 0) {
      this.#treeOptions = { ...this.#treeOptions, ...opts }
      this.#tree = createChapterTree(this.#tree.toChapter(), this.#treeOptions)
    }
    return this.#tree
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeWarnings(input: unknown): ChapterDocWarning[] {
  if (!input || !Array.isArray(input)) return []
  const result: ChapterDocWarning[] = []
  for (const w of input) {
    if (w && typeof w === 'object') {
      const id = (w as Record<string, unknown>).id
      const text = String((w as Record<string, unknown>).text ?? '')
      if (id !== undefined && id !== null && id !== '') {
        result.push({ id: typeof id === 'number' ? id : String(id), text })
      }
    }
  }
  return result
}

function extractExtraMeta(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const meta: Record<string, unknown> = {}
  for (const key of Object.keys(data)) {
    // `terms` is a known key: it belongs to the chapter, not to the extra frontmatter.
    if (key === 'number' || key === 'series' || key === 'warnings' || key === 'terms') continue
    meta[key] = data[key]
  }
  return Object.keys(meta).length > 0 ? meta : undefined
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

/**
 * Serialize a ChapterDoc into markdown.
 *
 * Output format:
 * ```markdown
 * ---
 * number: 1
 * series: chapter09.en.md, chapter10.en.md
 * warnings:
 *   - id: 1
 *     text: Type on line 2, with `HUIJKL` text
 * ---
 *
 * # Title
 *
 * Line one
 * Line two
 *
 * Next paragraph
 * next line
 * ```
 *
 * Note: frontmatter is kept as raw YAML (not fed to remark) to preserve
 * exact formatting. Only the body + title are run through formatString; the frontmatter
 * block itself is serialized by `chapter-doc-frontmatter.ts`.
 */
export async function writeChapterDoc(doc: ChapterDoc): Promise<string> {
  const title = doc.chapter.title
  const body = doc.chapter.content
  const parts: string[] = []

  const frontmatter = serializeFrontmatter(doc)
  if (frontmatter) parts.push(frontmatter)
  parts.push('')
  parts.push(`# ${title}`)

  if (body.trim().length > 0) {
    parts.push('')
    parts.push(body)
  }

  parts.push('')
  // Only format the body (not the frontmatter YAML block, which remark would mangle)
  const bodyStart = parts.indexOf(`# ${title}`)
  const frontmatterLines = parts.slice(0, bodyStart)
  const bodyLines = parts.slice(bodyStart)
  const rawFrontmatter = frontmatterLines.join('\n')
  const rawBody = bodyLines.join('\n')

  const formattedBodyResult = await formatString(rawBody)
  const formattedBody = formattedBodyResult.formatted

  // Remove leading blank line that formatString may add before the heading
  if (rawFrontmatter) {
    return `${rawFrontmatter}\n${formattedBody}`
  }
  return formattedBody.replace(/^\n+/, '')
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

function extractTitle(content: string): { title: string; bodyStartLine: number } {
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    const trimmed = line.trim()
    if (trimmed.startsWith('# ')) {
      return { title: trimmed.slice(2).trim(), bodyStartLine: i + 1 }
    }
  }
  throw new Error('Failed to parse chapter markdown: no h1 title found')
}

/** Parse the body after `# title` into normalized paragraph text (tree-faithful, `---` stays a line). */
function parseBody(content: string, bodyStartLine: number, title: string): string {
  const bodyText = content.split('\n').slice(bodyStartLine).join('\n')
  const tree = createChapterTree(
    new Chapter({
      id: DOC_CHAPTER_ID,
      meta: { bookId: DOC_BOOK_ID },
      text: `# ${title}\n\n${bodyText}`,
    }),
    { splitChunks: chapterDocChunks },
  )
  return tree
    .paragraphs()
    .map((paragraph) => paragraph.text)
    .join('\n\n')
}

export function readChapterDoc(markdown: string): ChapterDocNode {
  const { data, content } = matter(markdown)
  const { title, bodyStartLine } = extractTitle(content)
  const body = parseBody(content, bodyStartLine, title)

  const n = Number(data.number)
  const dataRecord = data as Record<string, unknown>

  return new ChapterDocNode({
    number: Number.isFinite(n) ? n : undefined,
    series: data.series ? String(data.series) : undefined,
    warnings: normalizeWarnings(data.warnings),
    meta: extractExtraMeta(dataRecord),
    chapter: new Chapter({
      id: DOC_CHAPTER_ID,
      meta: { bookId: DOC_BOOK_ID },
      text: `# ${title}\n\n${body}`,
      // The report the translator captured; absent/malformed frontmatter reads as none.
      terms: toReportedTerms(dataRecord.terms),
    }),
  })
}

// ---------------------------------------------------------------------------
// Tool
// ---------------------------------------------------------------------------

/** Variable holding the built {@link ChapterDoc}. */
export const VAR_CHAPTER_DOC = 'chapterDoc'

export interface ChapterDocToolInput {
  title: string
  /** Body content: markdown, domain `Chapter`, tree/node view, or legacy paragraph array. */
  body: ChapterBodyInput
  number?: number
  series?: string
  warnings?: ChapterDocWarning[]
  /** Extra frontmatter keys; known keys here override generated `number`/`series`/`warnings`. */
  meta?: Record<string, unknown>
}

/**
 * Stage payload of the `chapter-doc-build` chain: the frontmatter fields plus `env`, so the last
 * stage can rebuild the envelope. Each later stage adds the field it computed.
 */
type ChapterDocFields = {
  env: Exchange<ChapterDocToolInput>
  number: number | undefined
  series: string | undefined
  warnings: ChapterDocWarning[]
  extra: Record<string, unknown>
  terms: ReportedTerm[]
}
/** After `build`: the {@link ChapterDocNode} that the `chapterDoc` variable carries. */
type ChapterDocBuilt = ChapterDocFields & { doc: ChapterDocNode }

/** Stage 1: frontmatter fields from item, meta and variables; known `input.meta` keys win. */
const chapterDocFrontmatterStage = defineStage(
  'frontmatter',
  (env: Exchange<ChapterDocToolInput>) => {
    const input = itemOf(env)
    // No default: an absent number stays `undefined` so the frontmatter omits it
    // and downstream tools (chapterIndexer, emit filename) fall back to the
    // heading/title match instead of colliding on chapter1.md.
    let number =
      input.number ??
      (env.meta?.chapterNum as number | undefined) ??
      (env.meta?.chapter as number | undefined)
    let series =
      input.series ??
      getVariable<string>(env, 'chapterSeries') ??
      (env.meta?.chapterSeries as string | undefined)
    let warnings =
      input.warnings ?? normalizeWarnings(getVariable(env, 'warnings') ?? env.meta?.warnings)
    const extra: Record<string, unknown> = {}

    for (const [key, value] of Object.entries(input.meta ?? {})) {
      if (key === 'number') {
        const n = typeof value === 'number' ? value : Number(value)
        number = Number.isFinite(n) ? n : undefined
      } else if (key === 'series') {
        series = value === undefined || value === '' ? undefined : String(value)
      } else if (key === 'warnings') {
        warnings = normalizeWarnings(value)
      } else {
        extra[key] = value
      }
    }

    // An explicit `meta.terms` wins over what the body itself carries (same precedence as the
    // other known keys); otherwise the report travels with the chapter it was translated from.
    const metaTerms = input.meta?.terms
    const terms = metaTerms === undefined ? termsOfBody(input.body) : toReportedTerms(metaTerms)
    return { env, number, series, warnings, extra, terms }
  },
)

/** Stage 2: fields -> {@link ChapterDocNode} (H1 title + normalized body). */
const chapterDocBuildStage = defineStage('build', (s: ChapterDocFields) => ({
  ...s,
  doc: new ChapterDocNode({
    number: s.number,
    series: s.series,
    warnings: s.warnings,
    meta: Object.keys(s.extra).length > 0 ? s.extra : undefined,
    chapter: new Chapter({
      id: DOC_CHAPTER_ID,
      meta: { bookId: DOC_BOOK_ID },
      text: `# ${itemOf(s.env).title}\n\n${toChapterBody(itemOf(s.env).body)}`,
      terms: s.terms,
    }),
  }),
}))

/** Stage 3: doc -> markdown (frontmatter stays raw; only title + body go through remark). */
const chapterDocSerializeStage = defineStage('serialize', async (s: ChapterDocBuilt) => ({
  ...s,
  markdown: await writeChapterDoc(s.doc),
}))

/** Stage 4: markdown item plus the durable `chapterDoc` variable. */
const chapterDocRecordStage = defineStage('record', (s: ChapterDocBuilt & { markdown: string }) =>
  setVariable(withItem(s.env, s.markdown), VAR_CHAPTER_DOC, s.doc),
)

/**
 * `chapter-doc-build` stages: `frontmatter` → `build` → `serialize` → `record`.
 */
export const chapterDocBuildStages = [
  chapterDocFrontmatterStage,
  chapterDocBuildStage,
  chapterDocSerializeStage,
  chapterDocRecordStage,
] as const

/** Slot `build`: chapter input -> YAML-frontmatter markdown; records the `chapterDoc` variable. */
export const chapterDocBuild = defineTool<ChapterDocToolInput, string>({
  name: 'chapter-doc-build',
  version: '1.0.0',
  description: 'Serializes chapter metadata into YAML-frontmatter markdown.',

  args: [
    itemArg({ type: 'object', description: '`{ title, body, number?, series?, warnings? }`' }),
    metaArg({ name: 'chapterNum', type: 'number', description: 'chapter number fallback' }),
    metaArg({ name: 'chapter', type: 'number', description: 'legacy chapter-number fallback' }),
    metaArg({ name: 'chapterSeries', type: 'string', description: 'series label fallback' }),
    metaArg({ name: 'warnings', type: 'array', description: 'warnings fallback' }),
    variableArg({ name: 'chapterSeries', description: 'series label fallback' }),
    variableArg({ name: 'warnings', description: 'warnings fallback' }),
    variableArg({ name: VAR_CHAPTER_DOC, direction: 'out', description: 'built ChapterDocNode' }),
  ],
  annotations: [
    tool('TL064', {
      name: 'chapter-doc-build',
      description: 'Serializes chapter metadata into YAML-frontmatter markdown.',
      refs: [],
    }),
    category(['serializer']),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<ChapterDocToolInput>, Exchange<string>, ToolContext>(
      'chapter-doc-build',
      ctx,
      env.id,
      ...chapterDocBuildStages,
    )(env, ctx),
})

/** Stage payload of `chapter-doc-emit`: the envelope plus the target file (absent = nothing to emit). */
type ChapterDocTarget = { env: Exchange<string>; filename?: string }

/** Stage 1: resolve the output filename; only meta-marked chapters get one. */
const chapterDocTargetStage = defineStage('target', (env: Exchange<string>): ChapterDocTarget => {
  if (env.meta?.chapterNum === undefined && env.meta?.chapter === undefined) return { env }
  const doc = getVariable<ChapterDoc>(env, VAR_CHAPTER_DOC)
  const number =
    doc?.number ??
    (env.meta?.chapterNum as number | undefined) ??
    (env.meta?.chapter as number | undefined)
  if (number === undefined) {
    throw new Error(
      'chapter-doc-emit: cannot build output filename: no chapter number known ' +
        '(frontmatter `number` and meta.chapterNum/meta.chapter are all absent)',
    )
  }
  return { env, filename: `chapter${number}.md` }
})

/** Stage 2: append the `chapter` write intent to the `mdOutputs` variable. */
const chapterDocIntentStage = defineStage('intent', (target: ChapterDocTarget) => {
  if (!target.filename) return target.env
  return appendMdOutput(target.env, {
    name: 'chapter',
    subdir: '',
    filename: target.filename,
    content: itemOf(target.env),
  })
})

/**
 * `chapter-doc-emit` stages: `target` → `intent`. The write intent is observable per stage,
 * which is where a checkpoint or a metric for emitted files belongs.
 */
export const chapterDocEmitStages = [chapterDocTargetStage, chapterDocIntentStage] as const

/** Slot `emit`: only when meta carries a chapter number; intent targets the md:// root. */
export const chapterDocEmit = defineTool<string, string>({
  name: 'chapter-doc-emit',
  version: '1.0.0',
  description: "Appends item markdown to the mdOutputs variable as 'chapter' in .",
  args: [
    itemArg({ type: 'string', description: 'chapter markdown written as `chapter<N>.md`' }),
    metaArg({ name: 'chapterNum', type: 'number', description: 'chapter number fallback' }),
    metaArg({ name: 'chapter', type: 'number', description: 'legacy chapter-number fallback' }),
    variableArg({ name: VAR_CHAPTER_DOC, description: 'chapter doc number fallback' }),
    variableArg({ name: VAR_MD_OUTPUTS, direction: 'out', description: 'md:// write intent' }),
  ],
  annotations: [
    tool('TL203', {
      name: 'chapter-doc-emit',
      description: 'Appends chapter markdown to the mdOutputs variable.',
      refs: [],
    }),
    category(['serializer']),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
      'chapter-doc-emit',
      ctx,
      env.id,
      ...chapterDocEmitStages,
    )(env, ctx),
})

/** Slots: `build`, `emit`. Override with `chapterDoc.with({ emit: myTool })`. */
export const chapterDoc = annotate(
  withDeclaredArgs(
    defineComposableTool<ChapterDocToolInput, string, 'build' | 'emit'>({
      name: 'chapter-doc',
      version: '1.0.0',
      description:
        'Serializes chapter metadata (title, number, warnings, body) into YAML-frontmatter markdown.',
      slots: { build: chapterDocBuild, emit: chapterDocEmit },
    }),
    [
      itemArg({
        type: 'object',
        description: '`{ title, body, number?, series?, warnings?, meta? }` chapter input',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        description: 'chapter number used for the build and the emitted file name',
      }),
      variableArg({
        name: VAR_CHAPTER_DOC,
        type: 'object',
        direction: 'out',
        description: 'built ChapterDocNode',
      }),
      variableArg({
        name: VAR_MD_OUTPUTS,
        type: 'array',
        direction: 'out',
        description: '`chapter<N>.md` md:// write intent',
      }),
    ],
  ),
  tool('TL202', {
    name: 'chapter-doc',
    description: 'Serializes chapter metadata into YAML-frontmatter markdown.',
    refs: [],
  }),
  category(['serializer']),
)

export { ChapterMetadata } from './chapter-metadata.js'
