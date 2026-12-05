import {
  category,
  defineTool,
  itemArg,
  itemOf,
  metaArg,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import { appendMdOutput } from '../core/md-outputs.js'

/**
 * Stub schema emit tool for dry runs.
 * Tags markdown as mock and redirects to a subfolder.
 * No actual file writes are performed by this tool (the target handles writing).
 */
export const stubSchemaEmit = defineTool<string, string>({
  name: 'stub-schema-emit',
  version: '1.0.0',
  description: 'Dry-run schema emit stub that tags content and redirects to subfolder',
  args: [
    itemArg({ type: 'string', description: 'markdown body tagged with the mock-emit marker' }),
    metaArg({
      name: 'chapterNum',
      type: 'number',
      description: 'chapter number for the output name',
    }),
    variableArg({
      name: 'mdOutputs',
      type: 'array',
      direction: 'out',
      description: 'schema-mock/chapter<num>.mock.md output intent',
    }),
  ],
  annotations: [
    tool('TL237', {
      name: 'stub-schema-emit',
      description: 'Dry-run schema emit stub that redirects output.',
      refs: [],
    }),
    category(['stub']),
  ],
  invoke: async (env, _ctx) => {
    const n = (env.meta.chapterNum as number | undefined) ?? 1
    const content = `<!-- mock-emit -->\n${itemOf(env)}`
    return appendMdOutput(withItem(env, content), {
      name: 'schema-doc-mock',
      subdir: 'schema-mock',
      filename: `chapter${n}.mock.md`,
      content,
    })
  },
})
