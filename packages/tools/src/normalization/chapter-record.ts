import { category, defineTool, itemArg, itemOf, metaArg, tool, withItem, withMeta } from '@mt/core'
import type { FinderOutput, MarkdownFormatterOutput } from '../verification/chapter-validator.js'

/** Raw JSONL line: `key` is the source URL, `value` is `Chapter N: Title\n<body lines>`. */
export interface RawChapter {
  key: string
  value: string
}

/** Chapter record the normalization works on. */
export interface ChapterRecord {
  title: string
  body: string
  chapterNum: number
}

/**
 * `{ key, value }` -> `{ title, body, chapterNum }` (first line is the title). The number comes
 * from `Chapter N` in the title, else from `chapter-N` in the key; throws when neither has one.
 */
export function toChapterRecord(raw: RawChapter): ChapterRecord {
  const [first = '', ...rest] = raw.value.split('\n')
  const title = first.trim()
  const num = title.match(/^Chapter\s+(\d+)/i)?.[1] ?? raw.key.match(/chapter-(\d+)/i)?.[1]
  if (!num) throw new Error(`cannot detect chapter number in '${title}' (${raw.key})`)
  return { title, body: rest.join('\n'), chapterNum: Number(num) }
}

/** Maps a raw `{key,value}` line to `"title\nbody"` text and stores `meta.chapterNum`. */
export const chapterRecordMapper = defineTool<RawChapter, string>({
  name: 'chapter-record-mapper',
  version: '1.0.0',
  description: 'Maps a raw {key,value} line to a chapter record; item becomes "title\\nbody".',
  args: [
    itemArg({ type: 'object', description: 'raw { key, value } JSONL line' }),
    metaArg({
      name: 'chapterNum',
      type: 'number',
      description: 'written: chapter number parsed from the title or the key',
    }),
  ],
  annotations: [
    tool('TL206', {
      name: 'chapter-record-mapper',
      description: 'Maps a raw key/value line to a chapter record.',
      refs: [],
    }),
    category(['normalizer']),
  ],
  async invoke(env) {
    const rec = toChapterRecord(itemOf(env))
    return withMeta(withItem(env, `${rec.title}\n${rec.body}`), { chapterNum: rec.chapterNum })
  },
})

/** First line becomes `# title`; every other non-empty line becomes one paragraph. Returns `{ text }`. */
export const lineTextToMarkdown = defineTool<string, { text: string }>({
  name: 'line-text-to-markdown',
  version: '1.0.0',
  description: 'First line becomes "# title"; remaining lines become one paragraph each.',
  args: [
    itemArg({
      type: 'string',
      description: 'line text; output is a { text } markdown object',
    }),
  ],
  annotations: [
    tool('TL215', {
      name: 'line-text-to-markdown',
      description: 'Turns line text into a markdown title and paragraphs.',
      refs: [],
    }),
    category(['formatter']),
  ],
  async invoke(env) {
    const [title = '', ...rest] = itemOf(env).split('\n')
    const paragraphs = rest.filter((l) => l !== '')
    return withItem(env, { text: `# ${title}\n\n${paragraphs.join('\n\n')}\n` })
  },
})

/** Unwraps `{ text }` to a markdown string; undoes remark's `\[` escaping so `[system messages]` stay literal. */
export const unwrapMarkdownText = defineTool<MarkdownFormatterOutput | FinderOutput, string>({
  name: 'unwrap-markdown-text',
  version: '1.0.0',
  description:
    "Unwraps { text } to a markdown string; undoes remark's \\[ escaping so [system messages] stay literal.",
  args: [
    itemArg({
      type: 'object',
      description: 'markdown wrapper { text }; output is the unwrapped markdown string',
    }),
  ],
  annotations: [
    tool('TL246', {
      name: 'unwrap-markdown-text',
      description: 'Unwraps markdown text and restores literal brackets.',
      refs: [],
    }),
    category(['normalizer']),
  ],
  async invoke(env) {
    return withItem(env, itemOf(env).text.replace(/\\([[\]])/g, '$1'))
  },
})
