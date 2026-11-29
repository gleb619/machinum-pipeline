import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Exchange, ParsedUri, Target, TargetContext } from '@mt/core'
import { atomicWriteFile, category, itemOf, useCase } from '@mt/core'
import { VAR_BOOK } from './constants.js'
import { exchangeField } from './fields.js'
import { registerWaypointPair } from './registration.js'
import { resolveUriInContext } from './settings.js'

/**
 * Variable the `book-compiler` tool publishes (title, TOC, warnings).
 * Mirrors `VAR_BOOK` in `@mt/tools` — the waypoint package cannot import tools.
 */

interface BookTargetTocEntry {
  number: number | undefined
  title: string
  anchor: string
}

interface BookTargetWarning {
  code: string
  chapterNumber?: number
  message: string
}

interface BookTargetDoc {
  title: string
  toc: BookTargetTocEntry[]
  warnings: BookTargetWarning[]
}

export function createBookTarget<T>(uri: ParsedUri): Target<T> {
  let rootDir = ''
  let committedEnvelopes = 0

  return {
    uri: uri.raw,
    async open(ctx: TargetContext): Promise<void> {
      committedEnvelopes = 0
      rootDir = resolveUriInContext(uri, 'book', ctx)
      mkdirSync(rootDir, { recursive: true })
    },
    async write(env: Exchange<T>, _ctx: TargetContext): Promise<void> {
      if (!rootDir) {
        throw new Error(`book:// target '${uri.raw}' not opened. Call open() before write().`)
      }

      // Validate everything before the first write: a rejected envelope must not
      // leave a half-written book behind.
      const markdown = itemOf(env)
      if (typeof markdown !== 'string') {
        throw new Error(
          `book:// target '${uri.raw}' expects the book markdown as item, got ${typeof markdown}.`,
        )
      }
      const doc = exchangeField<BookTargetDoc>(env, VAR_BOOK)
      if (!doc) {
        throw new Error(
          `book:// target '${uri.raw}' found no book document — run the book-compiler tool first.`,
        )
      }

      const json = `${JSON.stringify(
        { title: doc.title, toc: doc.toc, warnings: doc.warnings },
        null,
        2,
      )}\n`

      await atomicWriteFile(join(rootDir, 'book.md'), markdown)
      await atomicWriteFile(join(rootDir, 'book.json'), json)
      committedEnvelopes += 1
    },
    async checkpoint(): Promise<number> {
      return committedEnvelopes
    },
    async close(_ctx: TargetContext): Promise<void> {
      // Nothing to close — every write is atomic.
    },
  }
}

registerWaypointPair({
  id: 'WT016',
  target: {
    factory: createBookTarget,
    name: 'book target',
    description: 'Writes book.md + book.json (TOC, warnings) atomically under a directory.',
    schemes: ['book'],
    useCase: useCase('UC082'),
    category: category(['storage']),
  },
})
