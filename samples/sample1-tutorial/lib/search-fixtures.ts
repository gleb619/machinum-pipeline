import { makeLorem, paragraphs } from './fixtures.js'

/**
 * Search-index fixture (pipe15): three chapter documents shaped like the `extract-search-doc`
 * input (`{ id, title, text, mtime, source }`).
 *
 * Chapter 1 carries the known word `beginning` (title and lead sentence) on top of the first
 * paragraph of `books/book1` chapter 1, so a query for `beginning` — and the typo `begining` —
 * must hit it. Chapter 2 is the first paragraph of book1 chapter 2, chapter 3 is seeded
 * lorem-ipsum. `mtime` values are fixed one day apart (chapter 3 is the newest), so `recent=1`
 * ordering is stable.
 */
export const SEARCH_INPUT = 'input/search-chapters.jsonl'

const FIRST_MTIME = 1_732_587_600_000
const DAY_MS = 86_400_000

export interface SearchChapter {
  id: string
  title: string
  text: string
  mtime: number
  source: { kind: 'jsonl'; ref: string; id: string }
}

function firstParagraph(markdown: string): string {
  const body = markdown.split('\n').filter((line) => line.trim() && !line.startsWith('#'))
  return body[0] ?? ''
}

/** `book1Chapter1` / `book1Chapter2` are the raw markdown of `books/book1/chapter-{1,2}.en.md`. */
export function searchChapters(book1Chapter1: string, book1Chapter2: string): SearchChapter[] {
  const lorem = makeLorem(707)
  const docs = [
    {
      title: 'Chapter 1 — The Beginning',
      text: `The beginning of the road. ${firstParagraph(book1Chapter1)}`,
    },
    { title: 'Chapter 2 — The Crossing', text: firstParagraph(book1Chapter2) },
    { title: 'Chapter 3 — The Ending', text: paragraphs(lorem, 2).join(' ') },
  ]
  return docs.map((doc, index) => {
    const id = `chapter-${index + 1}`
    return {
      id,
      ...doc,
      mtime: FIRST_MTIME + index * DAY_MS,
      source: { kind: 'jsonl', ref: SEARCH_INPUT, id },
    }
  })
}
