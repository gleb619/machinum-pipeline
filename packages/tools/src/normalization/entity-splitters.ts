import { itemOf, registry } from '@mt/core'
import {
  Chunk,
  type Exchange,
  LineWord,
  Paragraph,
  ParagraphLine,
  type Splitter,
  type SplitterContext,
  Token,
  type ToolContext,
} from '@mt/core'
import { heuristicTokenCount, splitLineUnits, splitParagraphUnits } from '@mt/core'
import { readChapterDoc } from '../modification/chapter-doc.js'
import { tokenizeWords } from './stat-freq.js'
import { resolveChunkSize, splitIntoChunks, tokenizeChunkDetailed } from './token-splitter.js'

interface ParagraphSource {
  chapterId: string
  chunkId: string
  text: string
}

interface LineSource {
  paragraphId: string
  text: string
}

interface WordSource {
  paragraphId: string
  lineId: string
  text: string
}

function metaString(
  env: Exchange<unknown>,
  key: 'chapterId' | 'chunkId' | 'paragraphId' | 'lineId',
): string | undefined {
  const value = env.meta[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function paragraphSource(env: Exchange<unknown>): ParagraphSource {
  const payload = itemOf(env)
  if (typeof payload === 'string') {
    return {
      chapterId: metaString(env, 'chapterId') ?? env.id,
      chunkId: metaString(env, 'chunkId') ?? env.id,
      text: payload,
    }
  }

  const item = asRecord(payload)
  if (
    item !== undefined &&
    typeof item.chapterId === 'string' &&
    typeof item.id === 'string' &&
    typeof item.text === 'string'
  ) {
    return { chapterId: item.chapterId, chunkId: item.id, text: item.text }
  }

  throw new Error(
    'paragraphSplitter: item must be a string or a Chunk-like object with id, chapterId and text',
  )
}

function lineSource(env: Exchange<unknown>): LineSource {
  const payload = itemOf(env)
  if (typeof payload === 'string') {
    return {
      paragraphId: metaString(env, 'paragraphId') ?? env.id,
      text: payload,
    }
  }

  const item = asRecord(payload)
  if (item !== undefined && typeof item.id === 'string' && typeof item.text === 'string') {
    return { paragraphId: item.id, text: item.text }
  }

  throw new Error('lineSplitter: item must be a string or a Paragraph-like object with id and text')
}

function wordSource(env: Exchange<unknown>): WordSource {
  const payload = itemOf(env)
  if (typeof payload === 'string') {
    const lineId = metaString(env, 'lineId') ?? env.id
    return {
      paragraphId: metaString(env, 'paragraphId') ?? lineId,
      lineId,
      text: payload,
    }
  }

  const item = asRecord(payload)
  if (item !== undefined && typeof item.id === 'string' && typeof item.text === 'string') {
    return {
      paragraphId: typeof item.paragraphId === 'string' ? item.paragraphId : item.id,
      lineId: item.id,
      text: item.text,
    }
  }

  throw new Error(
    'wordSplitter: item must be a string or a ParagraphLine-like object with id, text',
  )
}

/**
 * Chapter markdown → token-bounded Chunks splitter. Parses the markdown item with
 * `readChapterDoc`, joins its body paragraphs, resolves the token budget through
 * `resolveChunkSize` (honoring `meta.chunkSize`, `MT_CHUNK_SIZE`, settings and the
 * tunable chain), then splits with `splitIntoChunks`.
 */
export const chunkSplitter = {
  name: 'chunk-splitter',
  split(env: Exchange<unknown>, ctx?: SplitterContext): Chunk[] {
    const payload = itemOf(env)
    if (typeof payload !== 'string') {
      throw new Error('chunkSplitter: item must be a chapter markdown string')
    }
    const doc = readChapterDoc(payload)
    const chapterId = metaString(env, 'chapterId') ?? `chapter-${doc.number ?? 0}`
    const text = doc.chapter.content
    const targetTokens = resolveChunkSize(env, ctx as ToolContext | undefined)
    return splitIntoChunks(text, { targetTokens }).map(
      (body, index) =>
        new Chunk({
          id: `${chapterId}/chunk-${index + 1}`,
          chapterId,
          index,
          text: body,
          tokenCount: heuristicTokenCount(body),
        }),
    )
  },
} satisfies Splitter<Chunk>

/**
 * Chunk → Paragraph splitter. Accepts a chunk body string (ids from `meta.chunkId` /
 * `meta.chapterId`, falling back to the exchange id) or a `Chunk`-like object.
 */
export const paragraphSplitter: Splitter<Paragraph> = {
  name: 'paragraph-splitter',
  split(env) {
    const { chapterId, chunkId, text } = paragraphSource(env)
    return splitParagraphUnits(text).map(
      (part, index) =>
        new Paragraph({
          id: `${chunkId}/paragraph-${index + 1}`,
          chapterId,
          chunkId,
          index,
          text: part,
        }),
    )
  },
}

/**
 * Paragraph → ParagraphLine splitter. Accepts a paragraph body string (id from `meta.paragraphId`,
 * falling back to the exchange id) or a `Paragraph`-like object.
 */
export const lineSplitter: Splitter<ParagraphLine> = {
  name: 'line-splitter',
  split(env) {
    const { paragraphId, text } = lineSource(env)
    return splitLineUnits(text).map(
      (line, index) =>
        new ParagraphLine({
          id: `${paragraphId}/line-${index + 1}`,
          paragraphId,
          index,
          text: line,
        }),
    )
  },
}

/**
 * ParagraphLine → LineWord splitter. Accepts a line text string (ids from `meta.lineId` /
 * `meta.paragraphId`, falling back to the exchange id) or a `ParagraphLine`-like object.
 */
export const wordSplitter: Splitter<LineWord> = {
  name: 'word-splitter',
  split(env) {
    const { paragraphId, lineId, text } = wordSource(env)
    return tokenizeWords(text).map(
      (word, index) =>
        new LineWord({
          id: `${lineId}/word-${index + 1}`,
          paragraphId,
          lineId,
          text: word,
          index,
        }),
    )
  },
}

/**
 * Chunk → Token splitter (the alternate descent, sibling of paragraphs). Accepts a
 * chunk text or a `Chunk`-like object with `id` and `text`; ids are
 * `${chunkId}/token-N`.
 */
export const chunkTokenSplitter: Splitter<Token> = {
  name: 'token-splitter',
  async split(env) {
    const payload = itemOf(env)
    const item = asRecord(payload)
    const text =
      typeof payload === 'string'
        ? payload
        : item !== undefined && typeof item.text === 'string'
          ? item.text
          : undefined
    if (text === undefined) {
      throw new Error('tokenSplitter: item must be a string or a Chunk-like object with text')
    }
    const chunkId =
      item !== undefined && typeof item.id === 'string'
        ? item.id
        : (metaString(env, 'chunkId') ?? env.id)
    const { tokens } = await tokenizeChunkDetailed(text)
    return tokens.map(
      (token, index) =>
        new Token({
          id: `${chunkId}/token-${index + 1}`,
          chunkId,
          tokenId: token.tokenId,
          text: token.text,
          index,
        }),
    )
  },
}

registry.registerSplitter('chunks', chunkSplitter)
registry.registerSplitter('paragraphs', paragraphSplitter)
registry.registerSplitter('lines', lineSplitter)
registry.registerSplitter('words', wordSplitter)
registry.registerSplitter('tokens', chunkTokenSplitter)
