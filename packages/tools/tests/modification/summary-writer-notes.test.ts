import { getVariable } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createSummaryWriter } from '../../src/modification/book-outputs.js'
import { notesJsonSchema } from '../../src/normalization/schema/summary.js'
import { exchangeOf } from '../exchange-helper.js'
import { installRouter, toolContext } from '../schema/mock-router.js'
import type { MockRouter } from '../schema/mock-router.js'

let router: MockRouter | undefined

afterEach(() => {
  router?.restore()
  router = undefined
})

interface MdOutput {
  filename: string
  subdir?: string
  content: string
}

function outputsOf(exchange: { variables: unknown }): MdOutput[] {
  return getVariable<MdOutput[]>(exchange as never, 'mdOutputs') ?? []
}

function cleanNotes(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `Note ${index + 1} records one chapter fact.`)
}

function renderedBlock(notes: string[]): string {
  return notes.map((note) => `- ${note}`).join('\n')
}

/** A chapter long enough that a few notes stay under the 25 % R6 cap. */
function longChapter(heading: string): string {
  const body = Array.from(
    { length: 40 },
    (_, index) => `Sentence ${index + 1} records one more small chapter fact.`,
  ).join(' ')
  return `${heading}\n\n${body}`
}

const LONG_CHAPTER = longChapter('# Chapter 1: The Road from Thornhaven')
const LONG_CHAPTER_TWO = longChapter('# Chapter 2: Ambush in the Darkwood')

describe('createSummaryWriter with the json notes route', () => {
  it('sends the strict notes schema for the forwarded count and writes the summary file', async () => {
    const notes = cleanNotes(3)
    router = installRouter([JSON.stringify({ notes })])

    const writer = createSummaryWriter({ notesFormat: 'json', count: 3 })
    const out = await writer.invoke(exchangeOf(LONG_CHAPTER), toolContext())

    expect(router.calls[0]?.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'summary_notes', strict: true, schema: notesJsonSchema(3) },
    })
    const system = router.calls[0]?.messages[0]?.content ?? ''
    expect(system).toContain('## Output contract (JSON notes mode)')
    expect(router.lastPrompt()).toContain('exactly 3')
    expect(getVariable(out, 'summary')).toBe(renderedBlock(notes))
    const [file] = outputsOf(out)
    expect(file?.filename).toBe('chapter1.summary.md')
    const expected = `# Chapter 1: The Road from Thornhaven\n\n## Summary\n\n${renderedBlock(notes)}\n`
    expect(file?.content).toBe(expected)
  })

  it('renders one summary file per batched chapter from its own notes', async () => {
    const first = cleanNotes(2)
    const second = ['Second chapter opens with an ambush.', 'Aldric rolls behind an oak.']
    router = installRouter([JSON.stringify({ notes: first }), JSON.stringify({ notes: second })])

    const writer = createSummaryWriter({ notesFormat: 'json', count: 2 })
    const out = await writer.invoke(
      exchangeOf(LONG_CHAPTER, {}, [LONG_CHAPTER, LONG_CHAPTER_TWO]),
      toolContext(),
    )

    const files = outputsOf(out)
    expect(files.map((file) => file.filename)).toEqual([
      'chapter1.summary.md',
      'chapter2.summary.md',
    ])
    expect(files[0]?.content).toContain(renderedBlock(first))
    expect(files[1]?.content).toContain(renderedBlock(second))
  })
})

describe('createSummaryWriter default route', () => {
  it('keeps the brief bullet contract and sends no response schema', async () => {
    const markdown = `# Chapter 1: Start\n\n${Array.from({ length: 60 }, () => 'word').join(' ')}`
    router = installRouter(['- The first event happened today.\n- Then the second event happened.'])

    const writer = createSummaryWriter()
    const out = await writer.invoke(exchangeOf(markdown), toolContext())

    expect(router.calls[0]?.response_format).toBeUndefined()
    const system = router.calls[0]?.messages[0]?.content ?? ''
    expect(system).toContain('## Output contract (brief bullet-list mode)')
    expect(system).not.toContain('## Output contract (JSON notes mode)')
    const [file] = outputsOf(out)
    expect(file?.content).toContain('## Summary')
  })
})
