import { category, defineTool, itemArg, tool, variableArg } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { MAX_SCHEMA_LINES } from '@mt/core'
import { DIAGRAM_KEYWORD_RE, EDGE_RE } from '../../constants.js'
import { roundTripIssue, stripCodeFence } from './doc.js'
import type { ChapterSource } from './doc.js'
import { runExtractor } from './extractor.js'
import type { ExtractorSpec } from './extractor.js'
import type { PromptValidation, SchemaDocLlmOptions } from './llm.js'

export const SCHEMA_SYSTEM_PROMPT =
  'You model a document chapter as a mermaid diagram. Reply with mermaid code only: a first line ' +
  'declaring `graph TD`, then one `A --> B` edge per line with short bracketed labels. ' +
  'No prose, no markdown headings, no ``` fences.'

export const SCHEMA_USER_PROMPT =
  'Describe the structure of this chapter as a mermaid graph with at most 12 nodes.\n\n' +
  '# {{title}}\n\n{{body}}'

/** Back-compat alias of the shared schema line cap. */
// constants-allow: value derived from runtime/module state
const MAX_LINES = MAX_SCHEMA_LINES

/** Strips a stray mermaid fence and rejects answers that are not a diagram. */
function validateSchema(content: string, source: ChapterSource): PromptValidation<string> {
  const diagram = stripCodeFence(content, 'mermaid')
  const lines = diagram.split('\n').filter((line) => line.trim().length > 0)

  if (lines.length === 0) {
    return { ok: false, reason: 'the response contains no mermaid diagram' }
  }
  const first = (lines[0] ?? '').trim()
  if (!DIAGRAM_KEYWORD_RE.test(first)) {
    return {
      ok: false,
      reason: `the diagram must start with a mermaid type declaration (got "${first}")`,
    }
  }
  if (lines.length > MAX_LINES) {
    return {
      ok: false,
      reason: `${lines.length} lines is more than the ${MAX_LINES} accepted - keep the graph smaller`,
    }
  }
  if (!lines.some((line) => EDGE_RE.test(line))) {
    return {
      ok: false,
      reason: 'the diagram has no edges - connect the nodes with `A --> B` lines',
    }
  }

  const parseIssue = roundTripIssue(
    { ...source.doc, schema: diagram },
    (doc) => doc.schema,
    'schema',
  )
  if (parseIssue) {
    return { ok: false, reason: parseIssue }
  }

  return { ok: true, value: diagram }
}

/** Deterministic diagram: the parsed `## Schema` block, else a title-rooted graph. */
export function fallbackDiagram(source: ChapterSource): string {
  if (source.doc.schema) {
    return source.doc.schema
  }
  const titleText = source.doc.title.replace(/^Chapter \d+: /, '') || 'Unknown'
  return `graph TD\n    ${titleText} --> Next`
}

// constants-allow: typed with a module-local type
const SPEC: ExtractorSpec<string> = {
  key: 'schema',
  defaults: () => ({
    systemPrompt: SCHEMA_SYSTEM_PROMPT,
    userPrompt: SCHEMA_USER_PROMPT,
  }),
  validate: (content, run) => validateSchema(content, run.source),
  fallback: (run) => fallbackDiagram(run.source),
  empty: '',
}

/**
 * Builds the LLM-backed mermaid schema generator.
 *
 * Per-envelope overrides come from variable `schemaDocLlm` or variable `schemaPrompt` /
 * variable `schemaSystemPrompt`. Fallback order when the loop guard is exhausted: the
 * schema-doc `## Schema` block, then a generated single-edge `graph TD`.
 */
export function createSchemaTool(options?: SchemaDocLlmOptions) {
  return defineTool<string, string>({
    name: 'schema',
    version: '1.1.0',
    description:
      'Generates a mermaid structure diagram for the chapter with an LLM through the OpenRouter ' +
      'proxy. Loop-guarded retries fall back to the schema-doc Schema block, then a generated ' +
      '`graph TD`. Stores variable `schema`.',
    annotations: [
      tool('TL109', {
        name: 'schema',
        description: 'Generates a mermaid structure diagram for a chapter.',
        refs: [],
      }),
      category(['extractor', 'llm']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'chapter markdown or schema-doc to build the structure diagram for',
      }),
      variableArg({
        name: 'schemaDocLlm',
        type: 'object',
        description: 'LLM overrides (model, temperature, maxTokens, maxAttempts, routerUrl)',
      }),
      variableArg({
        name: 'schemaPrompt',
        type: 'string',
        description: 'user prompt template override with `{{title}}` / `{{body}}` placeholders',
      }),
      variableArg({
        name: 'schemaSystemPrompt',
        type: 'string',
        description: 'system prompt template override',
      }),
      variableArg({
        name: 'schema',
        type: 'string',
        direction: 'out',
        description: 'mermaid structure diagram set as an output variable',
      }),
      variableArg({
        name: 'schemaLlm',
        type: 'object',
        direction: 'out',
        description: 'LLM attempt metadata (attempts, tokens, model, fallbackUsed)',
      }),
      variableArg({
        name: 'schemaByItem',
        type: 'array',
        direction: 'out',
        description: 'per-item diagrams set as an output variable when the envelope has items',
      }),
      variableArg({
        name: 'schemaChunks',
        type: 'array',
        direction: 'out',
        description: 'chunk records set as an output variable when the input was chunked',
      }),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      return runExtractor(SPEC, env, ctx, options ?? {}, {})
    },
  })
}

/** Schema tool with the default prompts and model. */
export const schemaTool = createSchemaTool()
