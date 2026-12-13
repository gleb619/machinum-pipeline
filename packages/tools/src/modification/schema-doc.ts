import { md } from '@markschema/mdshape'
import type { TypeMdIssue } from '@markschema/mdshape'
import {
  annotate,
  category,
  defineComposableTool,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  metaArg,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, Stage, ToolContext } from '@mt/core'
import matter from 'gray-matter'

import { ATX_HEADING_RE, FENCE_RE } from '../constants.js'
import { VAR_MD_OUTPUTS, mdOutputEmitter } from '../core/md-outputs.js'
import { toolStageChain } from '../core/stage-chain.js'
import { withDeclaredArgs } from './composable-args.js'

export interface ChapterDocWarning {
  id: string | number
  text: string
}

export interface SchemaDocMetadata {
  chapter: number
  wordCount: number
  tokenCount: number
  charLength: number
}

export interface SchemaDocEnvelope {
  title: string
  metadata: SchemaDocMetadata
  summary: string
  entities: { index: number; name: string }[]
  vocabulary: string[]
  schema?: string
  frontmatter?: Record<string, unknown>
}

// mdshape schema for structured schema-doc markdown:
// # Title
// ## Metadata  →  | chapter | wordCount | tokenCount | charLength |
// ## Summary   →  <paragraph>
// ## Entities  →  ```csv … ```
// ## Vocabulary →  ```csv … ```
// ## Schema    →  ```mermaid … ```
const schemaDocSchema = md.document({
  title: md.heading(1),
  metadata: md
    .section('Metadata')
    .tables(
      md.preprocess(
        (table: { rows: string[][] }) => {
          const row = table.rows[0]
          if (!row) return undefined
          return {
            chapter: row[0],
            wordCount: row[1],
            tokenCount: row[2],
            charLength: row[3],
          }
        },
        md.object({
          chapter: md.coerce.number(),
          wordCount: md.coerce.number(),
          tokenCount: md.coerce.number(),
          charLength: md.coerce.number(),
        }),
      ),
    )
    .optional(),
  summary: md.section('Summary').paragraph(),
  entities: md
    .section('Entities')
    .code(md.object({ code: md.string() }))
    .optional(),
  vocabulary: md
    .section('Vocabulary')
    .code(md.object({ code: md.string() }))
    .optional(),
  schemaSection: md
    .section('Schema')
    .code(md.object({ code: md.string() }))
    .optional(),
})

/** Parse CSV content into rows. */
export function parseCsvRows(code: string): string[][] {
  const lines = code.trim().split('\n')
  return lines.map((line) => line.split(','))
}

/** Format rows into CSV content. */
export function formatCsv(rows: string[][]): string {
  return rows.map((row) => row.join(',')).join('\n')
}

/**
 * Rewrite body ATX headings as bold text. schema-doc sections are H2, so an
 * inner heading in a plain-markdown chapter would otherwise close `## Summary`
 * and drop everything after it (or leave it empty, which mdshape rejects).
 * Fenced code blocks are left verbatim.
 */
function demoteHeadings(body: string): string {
  const lines = body.split('\n')
  const result: string[] = []
  let openFence: string | undefined

  for (const line of lines) {
    const fence = FENCE_RE.exec(line)?.[1]
    if (fence) {
      const marker = fence.charAt(0)
      if (openFence === undefined) openFence = marker
      else if (openFence === marker) openFence = undefined
      result.push(line)
      continue
    }
    if (openFence) {
      result.push(line)
      continue
    }
    const headingText = ATX_HEADING_RE.exec(line)?.[1]?.trim()
    result.push(headingText ? `**${headingText}**` : line)
  }

  return result.join('\n')
}

/** Normalize simple markdown (`# Title\n\nBody`) into schema-doc format. */
function normalizeToSchemaDoc(content: string): string {
  const trimmed = content.trim()
  if (trimmed.includes('## Summary')) {
    return trimmed
  }

  const lines = trimmed.split('\n')
  const titleLine = lines[0]
  if (!titleLine?.startsWith('# ')) {
    throw new Error(
      'Invalid markdown: expected # Title at start or schema-doc format with ## Summary',
    )
  }

  const title = titleLine.slice(2).trim()
  const body = demoteHeadings(lines.slice(1).join('\n').trim())

  return [
    `# ${title}`,
    '',
    '## Metadata',
    '',
    '| chapter | wordCount | tokenCount | charLength |',
    '|---------|-----------|------------|------------|',
    '| 0 | 0 | 0 | 0 |',
    '',
    '## Summary',
    '',
    body,
    '',
  ].join('\n')
}

/** Parse a schema-doc markdown string into a typed envelope using mdshape. */
export function readDoc(markdown: string): SchemaDocEnvelope {
  const { data: frontmatterData, content } = matter(markdown)
  const normalized = normalizeToSchemaDoc(content)

  const issues: TypeMdIssue[] = []
  const data = schemaDocSchema.run(normalized, { issues, path: [] })

  const optionalSections = ['entities', 'vocabulary', 'schemaSection']
  const realIssues = issues.filter(
    (issue) =>
      !(
        issue.code === 'missing_section' &&
        issue.path.length === 1 &&
        optionalSections.includes(String(issue.path[0]))
      ),
  )

  if (realIssues.length > 0) {
    const formatted = realIssues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('\n')
    throw new Error(`Failed to parse schema-doc markdown:\n${formatted}`)
  }

  const { title, summary, metadata, entities, vocabulary, schemaSection } = data ?? {}

  const metaRow = metadata?.[0]
  if (!metaRow) {
    throw new Error('Missing required Metadata section')
  }

  const parsedEntities = entities?.[0]?.code
    ? parseCsvRows(entities[0].code)
        .slice(1)
        .map((row) => ({
          index: Number(row[0]),
          name: row[1] ?? '',
        }))
    : []

  const parsedVocabulary = vocabulary?.[0]?.code
    ? parseCsvRows(vocabulary[0].code)
        .slice(1)
        .map((row) => row[0] ?? '')
        .filter(Boolean)
    : []

  return {
    title: title ?? '',
    metadata: {
      chapter: Number(metaRow.chapter),
      wordCount: Number(metaRow.wordCount),
      tokenCount: Number(metaRow.tokenCount),
      charLength: Number(metaRow.charLength),
    },
    summary: summary ?? '',
    entities: parsedEntities,
    vocabulary: parsedVocabulary,
    schema: schemaSection?.[0]?.code,
    frontmatter: Object.keys(frontmatterData).length > 0 ? frontmatterData : undefined,
  }
}

/** Reconstruct a schema-doc markdown string from a typed envelope. */
export function writeDoc(doc: SchemaDocEnvelope): string {
  const lines: string[] = []

  if (doc.frontmatter && Object.keys(doc.frontmatter).length > 0) {
    lines.push('---')
    for (const [key, value] of Object.entries(doc.frontmatter)) {
      lines.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    }
    lines.push('---', '')
  }

  lines.push(`# ${doc.title}`, '')
  lines.push(
    '## Metadata',
    '',
    '| chapter | wordCount | tokenCount | charLength |',
    '|---------|-----------|------------|------------|',
    `| ${doc.metadata.chapter} | ${doc.metadata.wordCount} | ${doc.metadata.tokenCount} | ${doc.metadata.charLength} |`,
    '',
  )
  lines.push('## Summary', '', doc.summary, '')

  if (doc.entities.length > 0) {
    lines.push(
      '## Entities',
      '',
      '```csv',
      formatCsv([['index', 'name'], ...doc.entities.map((e) => [String(e.index), e.name])]),
      '```',
      '',
    )
  }

  if (doc.vocabulary.length > 0) {
    lines.push(
      '## Vocabulary',
      '',
      '```csv',
      formatCsv([['word'], ...doc.vocabulary.map((w) => [w])]),
      '```',
      '',
    )
  }

  if (doc.schema) {
    lines.push('## Schema', '', '```mermaid', doc.schema, '```', '')
  }

  return lines.join('\n')
}

function extractTitleFromInput(item: unknown, chapterNum: number): string {
  if (typeof item === 'string') {
    const firstLine = item.trim().split('\n')[0] || ''
    if (firstLine.startsWith('# ')) {
      return firstLine.slice(2).trim()
    }
  }
  const record = item as Record<string, unknown> | undefined
  if (record && typeof record.title === 'string') {
    return record.title
  }
  return `Chapter ${chapterNum}`
}

/** Stage payload: the envelope variables the schema-doc envelope is built from. */
interface SchemaDocSources {
  env: Exchange<unknown>
  chapterNum: number
  summary: string
  entities: { index: number; name: string }[]
  vocabulary: string[]
  schema: string | undefined
  wordCount: number
  tokenCount: number
  charLength: number
  payload: unknown
}

/** Stage payload after `compose`: the typed schema-doc envelope. */
interface SchemaDocComposed extends SchemaDocSources {
  doc: SchemaDocEnvelope
}

/** Stage payload after `render`: the schema-doc markdown. */
interface SchemaDocRendered extends SchemaDocComposed {
  markdown: string
}

const schemaDocBuildStages: [
  Stage<Exchange<unknown>, SchemaDocSources, ToolContext>,
  Stage<SchemaDocSources, SchemaDocComposed, ToolContext>,
  Stage<SchemaDocComposed, SchemaDocRendered, ToolContext>,
  Stage<SchemaDocRendered, Exchange<string>, ToolContext>,
] = [
  defineStage<Exchange<unknown>, SchemaDocSources, ToolContext>('collect', (env) => {
    const meta = (env.meta || {}) as Record<string, unknown>
    const payload = itemOf(env)
    return {
      env,
      chapterNum: schemaDocChapterNum(meta),
      summary: getVariable<string>(env, 'summary') || '',
      entities: getVariable<{ index: number; name: string }[]>(env, 'entities') || [],
      vocabulary: getVariable<string[]>(env, 'vocabulary') || [],
      schema: getVariable<string>(env, 'schema'),
      wordCount: getVariable<number>(env, 'wordCount') || 0,
      tokenCount: getVariable<number>(env, 'tokenCount') || 0,
      charLength:
        getVariable<number>(env, 'charLength') ||
        (typeof payload === 'string' ? payload.length : 0),
      payload,
    }
  }),
  defineStage<SchemaDocSources, SchemaDocComposed, ToolContext>('compose', (s) => ({
    ...s,
    doc: {
      title: extractTitleFromInput(s.payload, s.chapterNum),
      metadata: {
        chapter: s.chapterNum,
        wordCount: s.wordCount,
        tokenCount: s.tokenCount,
        charLength: s.charLength,
      },
      summary: s.summary,
      entities: s.entities,
      vocabulary: s.vocabulary,
      schema: s.schema,
    },
  })),
  defineStage<SchemaDocComposed, SchemaDocRendered, ToolContext>('render', (s) => ({
    ...s,
    markdown: writeDoc(s.doc),
  })),
  defineStage<SchemaDocRendered, Exchange<string>, ToolContext>('record', (s) =>
    withItem(s.env, s.markdown),
  ),
]

/** Slot `build`: exchange variables -> schema-doc markdown (pure, no mdOutputs). */
export const schemaDocBuild = defineTool<unknown, string>({
  name: 'schema-doc-build',
  version: '1.0.0',
  description: 'Builds schema-doc markdown from envelope metadata.',
  args: [
    itemArg({
      type: 'object',
      description: 'chapter input; a `# Title` line or an object with `title` provides the heading',
    }),
    metaArg({
      name: 'chapterNum',
      type: 'number',
      description: 'chapter number for the metadata row',
    }),
    metaArg({
      name: 'chapter',
      type: 'number',
      description: 'legacy chapter number fallback',
    }),
    variableArg({ name: 'summary', type: 'string', description: 'summary section text' }),
    variableArg({
      name: 'entities',
      type: 'array',
      description: '`{ index, name }[]` entities table',
    }),
    variableArg({ name: 'vocabulary', type: 'array', description: 'vocabulary words' }),
    variableArg({ name: 'schema', type: 'string', description: 'mermaid schema diagram' }),
    variableArg({ name: 'wordCount', type: 'number', description: 'word count metadata row' }),
    variableArg({ name: 'tokenCount', type: 'number', description: 'token count metadata row' }),
    variableArg({
      name: 'charLength',
      type: 'number',
      description: 'character length metadata row (item length when absent)',
    }),
  ],
  annotations: [
    tool('TL230', {
      name: 'schema-doc-build',
      description: 'Builds schema-doc markdown from envelope metadata.',
      refs: [],
    }),
    category(['serializer']),
  ],
  async invoke(env: Exchange<unknown>, ctx: ToolContext): Promise<Exchange<string>> {
    const chain = toolStageChain<Exchange<unknown>, Exchange<string>, ToolContext>(
      'schema-doc-build',
      ctx,
      env.id,
      ...schemaDocBuildStages,
    )
    return chain(env, ctx)
  },
})

function schemaDocChapterNum(meta: Record<string, unknown>): number {
  return (meta.chapterNum as number) || (meta.chapter as number) || 1
}

/** Slot `emit`: markdown -> `mdOutputs` intent for `<target-root>/schema`. */
export const schemaDocEmit = annotate(
  mdOutputEmitter({
    name: 'schema-doc',
    subdir: 'schema',
    filename: (meta) => `chapter${schemaDocChapterNum(meta)}.schema.md`,
    toolName: 'schema-doc-emit',
  }),
  tool('TL231', {
    name: 'schema-doc-emit',
    description: 'Appends schema-doc markdown to the mdOutputs variable.',
    refs: [],
  }),
  category(['serializer']),
)

/**
 * Tool: builds a schema-doc markdown from meta and sets the mdOutputs variable for schema-doc writes.
 * Slots: `build`, `emit`. Override with `schemaDocWriter.with({ emit: myTool })`.
 */
export const schemaDocWriter = annotate(
  withDeclaredArgs(
    defineComposableTool<unknown, string, 'build' | 'emit'>({
      name: 'schema-doc-writer',
      version: '1.0.0',
      description:
        'Builds schema-doc markdown from envelope metadata. Sets the `mdOutputs` variable for writes.',
      slots: { build: schemaDocBuild, emit: schemaDocEmit },
    }),
    [
      itemArg({
        type: 'object',
        description: 'chapter input; a `# Title` line or an object with `title` sets the heading',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        description: 'chapter number for the metadata row and the emitted file name',
      }),
      variableArg({
        name: VAR_MD_OUTPUTS,
        type: 'array',
        direction: 'out',
        description: '`schema/chapter<N>.schema.md` md:// write intent',
      }),
    ],
  ),
  tool('TL232', {
    name: 'schema-doc-writer',
    description: 'Builds and emits schema-doc markdown.',
    refs: [],
  }),
  category(['serializer']),
)
