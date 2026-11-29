import { annotate, category, itemOf, tool } from '@mt/core'
import type { Pipeline, Source, Target, Tool } from '@mt/core'

/**
 * Fixture project for `GET /api/tools`: real `Pipeline` objects (no DSL), two annotated tools and
 * one plain tool, so the catalogue can be asserted end to end. The instances are exported only so
 * the file reads like a project module; the registry discovers them through the pipeline steps.
 */

const input: Source<string> = {
  uri: 'mock://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one' }
  },
}

const output: Target<string> = {
  uri: 'mock://out',
  async open() {},
  async write() {},
  async close() {},
}

/** Annotated tool: description and categories come from the annotations, not `Tool`. */
export const validator: Tool<string, string> = annotate(
  {
    name: 'chapter-validator',
    version: '2.1.0',
    description: 'Raw fallback description',
    cacheable: true,
    idempotent: true,
    args: [
      {
        name: 'minScore',
        target: 'variable',
        direction: 'in',
        type: 'number',
        required: true,
        description: 'Pass mark for a chapter',
        default: '0.7',
      },
      {
        name: 'validationReport',
        target: 'variable',
        direction: 'out',
        description: 'Report the tool writes back',
      },
    ],
    async invoke(exchange) {
      return exchange
    },
  },
  tool('TL901', { description: 'Validates a chapter against the ladder.' }),
  category(['validator', 'markdown']),
)

/** Unannotated tool: the registry falls back to `Tool.description` with no categories. */
export const upper: Tool<string, string> = {
  name: 'upper',
  version: '1.0.0',
  description: 'Uppercases the item',
  async invoke(exchange) {
    return { ...exchange, item: String(itemOf(exchange)).toUpperCase() }
  },
}

export const books: Pipeline<string, string> = {
  id: 'books',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mock://in', instance: input } },
    { type: 'tool', config: { name: 'chapter-validator', tool: validator } },
    { type: 'tool', config: { name: 'upper', tool: upper } },
    { type: 'target', config: { uri: 'mock://out', instance: output } },
  ],
}
