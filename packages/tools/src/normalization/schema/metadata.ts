import { category, defineTool, itemArg, metaArg, tool, variableArg } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import type { SchemaDocMetadata } from '../../modification/schema-doc.js'
import { metadataGroundTruth, parseMetadataRow, roundTripIssue } from './doc.js'
import type { ChapterSource } from './doc.js'
import { runExtractor } from './extractor.js'
import type { ExtractorRun, ExtractorSpec } from './extractor.js'
import type { PromptValidation, SchemaDocLlmOptions } from './llm.js'

export const METADATA_SYSTEM_PROMPT =
  'You fill the Metadata table of a schema document. Reply with exactly one markdown table: the ' +
  'header row `| chapter | wordCount | tokenCount | charLength |`, a separator row, then one row of ' +
  'four non-negative integers. Use the measured values you were given verbatim. No prose.'

export const METADATA_USER_PROMPT =
  'Build the Metadata table for this chapter.\n\n' +
  'Measured values to reuse verbatim: chapter={{chapter}} wordCount={{wordCount}} ' +
  'tokenCount={{tokenCount}} charLength={{charLength}}\n\n' +
  '# {{title}}\n\n{{body}}'

// constants-allow: typed with a module-local type
const FIELD_LABELS: Record<keyof SchemaDocMetadata, string> = {
  chapter: 'chapter',
  wordCount: 'wordCount',
  tokenCount: 'tokenCount',
  charLength: 'charLength',
}

function validateMetadata(
  content: string,
  source: ChapterSource,
  truth: SchemaDocMetadata,
): PromptValidation<SchemaDocMetadata> {
  const parsed = parseMetadataRow(content)
  if (!parsed) {
    return {
      ok: false,
      reason:
        'no metadata row found - reply with one markdown table row of four integers: ' +
        '| chapter | wordCount | tokenCount | charLength |',
    }
  }

  const wrong = (Object.keys(FIELD_LABELS) as (keyof SchemaDocMetadata)[]).filter(
    (field) => parsed[field] !== truth[field],
  )
  if (wrong.length > 0) {
    return {
      ok: false,
      reason: `you did not use the measured values: ${wrong
        .map(
          (field) => `${FIELD_LABELS[field]} must be ${truth[field]}, you wrote ${parsed[field]}`,
        )
        .join('; ')}`,
    }
  }

  const parseIssue = roundTripIssue(
    { ...source.doc, metadata: parsed },
    (doc) => doc.metadata,
    'metadata',
  )
  if (parseIssue) {
    return { ok: false, reason: parseIssue }
  }

  return { ok: true, value: parsed }
}

/** The measured counters of one item: the ground truth of the Metadata row. */
function truthOf(run: ExtractorRun): SchemaDocMetadata {
  return metadataGroundTruth(run.env, run.source, run.item)
}

// constants-allow: typed with a module-local type
const SPEC: ExtractorSpec<SchemaDocMetadata> = {
  key: 'metadata',
  defaults: () => ({
    systemPrompt: METADATA_SYSTEM_PROMPT,
    userPrompt: METADATA_USER_PROMPT,
  }),
  vars: (run) => {
    const truth = truthOf(run)
    return {
      chapter: truth.chapter,
      wordCount: truth.wordCount,
      tokenCount: truth.tokenCount,
      charLength: truth.charLength,
    }
  },
  validate: (content, run) => validateMetadata(content, run.source, truthOf(run)),
  fallback: (run) => truthOf(run),
  empty: { chapter: 1, wordCount: 0, tokenCount: 0, charLength: 0 },
}

/**
 * Builds the metadata tool.
 *
 * The four counters are known facts (run meta, the document itself, or the item
 * length), so they are handed to the model as ground truth and the loop guard
 * rejects any answer that rewrites them; the deterministic row is used when the
 * guard is exhausted. Per-envelope overrides: variable `schemaDocLlm`,
 * variable `metadataPrompt` / variable `metadataSystemPrompt`.
 */
export function createMetadataTool(options?: SchemaDocLlmOptions) {
  return defineTool<string, string>({
    name: 'metadata',
    version: '1.1.0',
    description:
      'Extracts the schema-doc Metadata row (chapter, wordCount, tokenCount, charLength) with an ' +
      'LLM through the OpenRouter proxy, validated against the measured values and falling back to ' +
      'the deterministic row. Stores variable `metadata`.',
    annotations: [
      tool('TL219', {
        name: 'metadata',
        description: 'Extracts and validates the schema-doc metadata row.',
        refs: [],
        meta: { alsoCovers: ['TL081'] },
      }),
      category(['extractor', 'llm']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'chapter markdown or schema-doc to fill the Metadata row for',
      }),
      metaArg({
        name: 'chapterNum',
        type: 'number',
        description: 'source chapter number used when the document carries none',
      }),
      metaArg({
        name: 'chapter',
        type: 'number',
        description: 'legacy source chapter number fallback',
      }),
      variableArg({
        name: 'wordCount',
        type: 'number',
        description: 'pre-measured word count; falls back to meta.wordCount and the document',
      }),
      variableArg({
        name: 'tokenCount',
        type: 'number',
        description: 'pre-measured token count; falls back to meta.tokenCount and the document',
      }),
      variableArg({
        name: 'charLength',
        type: 'number',
        description: 'pre-measured character length; falls back to the document metadata',
      }),
      variableArg({
        name: 'schemaDocLlm',
        type: 'object',
        description: 'LLM overrides (model, temperature, maxTokens, maxAttempts, routerUrl)',
      }),
      variableArg({
        name: 'metadataPrompt',
        type: 'string',
        description: 'user prompt template override with `{{title}}` / `{{body}}` placeholders',
      }),
      variableArg({
        name: 'metadataSystemPrompt',
        type: 'string',
        description: 'system prompt template override',
      }),
      variableArg({
        name: 'metadata',
        type: 'object',
        direction: 'out',
        description:
          'validated `{ chapter, wordCount, tokenCount, charLength }` row set as an output variable',
      }),
      variableArg({
        name: 'metadataLlm',
        type: 'object',
        direction: 'out',
        description: 'LLM attempt metadata (attempts, tokens, model, fallbackUsed)',
      }),
      variableArg({
        name: 'metadataByItem',
        type: 'array',
        direction: 'out',
        description: 'per-item metadata rows set as an output variable when the envelope has items',
      }),
      variableArg({
        name: 'metadataChunks',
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

/** Metadata tool with the default prompts and model. */
export const metadataTool = createMetadataTool()
