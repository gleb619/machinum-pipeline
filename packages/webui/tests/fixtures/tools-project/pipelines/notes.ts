import { annotate, category, itemOf } from '@mt/core'
import type { Pipeline, Tool } from '@mt/core'

/**
 * Second fixture module: reuses the `upper` tool name so the catalogue merges one row across two
 * pipelines, and adds an argument-less tool (`args` stays empty, not null).
 */

const upperAgain: Tool<string, string> = {
  name: 'upper',
  version: '1.0.0',
  description: 'Uppercases the item',
  async invoke(exchange) {
    return { ...exchange, item: String(itemOf(exchange)).toUpperCase() }
  },
}

const slugify: Tool<string, string> = annotate(
  {
    name: 'slugify',
    version: '0.3.0',
    description: 'Turns the item into a slug',
    async invoke(exchange) {
      return { ...exchange, item: String(itemOf(exchange)).toLowerCase() }
    },
  },
  category(['text']),
)

const source: Tool<string, string>['invoke'] = async () => {
  throw new Error('fixture source never runs')
}

export const notes: Pipeline<string, string> = {
  id: 'notes',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'tool', config: { name: 'upper', tool: upperAgain } },
    { type: 'tool', config: { name: 'slugify', tool: slugify } },
    // A tool step is recognised by its `config.tool` instance only.
    { type: 'tool', config: { name: 'inline', invoke: source } },
  ],
}
