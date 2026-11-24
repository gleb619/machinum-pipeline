import { Chapter } from '@mt/core'

import type { ChapterDoc, ChapterDocNode } from '../src/modification/chapter-doc.js'

export function docChapter(title: string, body: string): Chapter {
  return new Chapter({
    id: 'chapter-doc',
    meta: { bookId: 'chapter-doc' },
    text: `# ${title}\n\n${body}`,
  })
}

export function createFullChapter(): ChapterDoc {
  return {
    number: 1,
    series: 'chapter09.en.md, chapter10.en.md',
    warnings: [
      { id: 1, text: 'Type on line 2, with `HUIJKL` text' },
      { id: 'lang', text: 'Strong language' },
    ],
    chapter: docChapter(
      'Chapter 1: The Road from Thornhaven',
      [
        'Sir Aldric tightened the strap of his battered leather satchel.',
        'The morning sun rose over the hills.',
        '',
        'The road from Thornhaven was long and treacherous.',
        'Bandits lurked in every shadow.',
      ].join('\n'),
    ),
  }
}

export function createSimpleChapter(): ChapterDoc {
  return {
    number: 2,
    warnings: [],
    chapter: docChapter('Simple Chapter', 'Just a single paragraph with one line.'),
  }
}

/** Paragraph lines as plain strings, in document order. */
export function paragraphLines(doc: ChapterDocNode): string[][] {
  return doc
    .chapterTree()
    .paragraphs()
    .map((paragraph) => paragraph.lines.map((line) => line.text))
}

export function paragraphText(doc: ChapterDocNode): string {
  return paragraphLines(doc)
    .map((lines) => lines.join(' '))
    .join(' ')
}

export function simulateFormatterPreserve(md: string): string {
  return md
}

export function simulateFormatterRewrapAt80(md: string): string {
  const result = md.replace(/ {2}\n/g, ' ')
  const lines = result.split('\n')
  const out: string[] = []
  for (const line of lines) {
    if (line.trim().length === 0) {
      out.push(line)
      continue
    }
    if (
      line.startsWith('#') ||
      line.startsWith('---') ||
      line.startsWith('number:') ||
      line.startsWith('series:') ||
      line.startsWith('warnings:') ||
      line.startsWith('  -')
    ) {
      out.push(line)
      continue
    }
    let remaining = line
    while (remaining.length > 80) {
      const wrapAt = remaining.lastIndexOf(' ', 80)
      const splitAt = wrapAt > 0 ? wrapAt : 80
      out.push(remaining.slice(0, splitAt))
      remaining = remaining.slice(splitAt).trimStart()
    }
    if (remaining.length > 0) out.push(remaining)
  }
  return out.join('\n')
}
