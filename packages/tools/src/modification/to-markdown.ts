import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  tool,
  useCase,
  variableArg,
} from '@mt/core'
import { setVariable, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import type { Heading, Paragraph, Root, RootContent, Text } from 'mdast'
import { remark } from 'remark'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'

import { toolStageChain } from '../core/stage-chain.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ToMarkdownInput {
  /** Optional top-level heading. */
  title?: string
  /** Body text; blank-line blocks become paragraphs. */
  body: string
}

// ---------------------------------------------------------------------------
// mdast helpers
// ---------------------------------------------------------------------------

function text(value: string): Text {
  return { type: 'text', value }
}

function heading1(title: string): Heading {
  return { type: 'heading', depth: 1, children: [text(title)] }
}

function paragraph(body: string): Paragraph {
  return { type: 'paragraph', children: [text(body)] }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Build a markdown document from a structured record using remark. */
export function recordToMarkdown(input: ToMarkdownInput): string {
  const children: RootContent[] = []

  const title = input.title?.trim()
  if (title) children.push(heading1(title))

  for (const block of input.body.split(/\n\s*\n/)) {
    const trimmed = block.trim()
    if (!trimmed) continue
    children.push(paragraph(trimmed))
  }

  const tree: Root = { type: 'root', children }
  const processor = remark().use(remarkGfm).use(remarkFrontmatter)
  return processor.stringify(tree)
}

// ---------------------------------------------------------------------------
// Pipeline tool
// ---------------------------------------------------------------------------

/** Stage payload after `normalize`: a legacy string body is already structured input. */
type MarkdownNormalized = { env: Exchange<ToMarkdownInput>; input: ToMarkdownInput }
/** After `render`: the markdown that becomes the output item. */
type MarkdownRendered = MarkdownNormalized & { markdown: string }

/** Stage: accept `ToMarkdownInput` or a bare markdown string. */
const markdownNormalizeStage = defineStage('normalize', (env: Exchange<ToMarkdownInput>) => {
  const item = itemOf(env)
  return {
    env,
    input: typeof item === 'string' ? { body: item } : { title: item.title, body: item.body },
  }
})

/** Stage: structured input -> markdown tree -> text. */
const markdownRenderStage = defineStage(
  'render',
  (s: MarkdownNormalized): MarkdownRendered => ({ ...s, markdown: recordToMarkdown(s.input) }),
)

/** Stage: markdown item plus the `toMarkdown` marker variable. */
const markdownRecordStage = defineStage('record', (s: MarkdownRendered) =>
  setVariable(withItem(s.env, s.markdown), 'toMarkdown', true),
)

/**
 * `to-markdown` stages: `normalize` → `render` → `record`. A metric or checkpoint registered
 * here sees the coerced input and the rendered text separately.
 */
export const toMarkdown = defineTool<ToMarkdownInput, string>({
  name: 'to-markdown',
  version: '1.0.0',
  description:
    'Builds markdown from structured input (title + body). Uses remark with GFM and frontmatter support.',
  args: [
    itemArg({
      type: 'object',
      description: '`{ title?, body }`; a bare markdown string is used as the body',
    }),
    variableArg({
      name: 'toMarkdown',
      type: 'boolean',
      direction: 'out',
      description: 'marker set once the item is rendered markdown',
    }),
  ],
  annotations: [
    tool('TL245', {
      name: 'to-markdown',
      description: 'Builds markdown from structured title and body input.',
      refs: ['UC058'],
    }),
    useCase('UC058'),
    category(['formatter']),
  ],
  invoke: (env, ctx) =>
    toolStageChain<Exchange<ToMarkdownInput>, Exchange<string>, ToolContext>(
      'to-markdown',
      ctx,
      env.id,
      markdownNormalizeStage,
      markdownRenderStage,
      markdownRecordStage,
    )(env, ctx),
})

export { toMarkdown as toMarkdownTool }
