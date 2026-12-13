import { createHash } from 'node:crypto'
import { createExchange, getVariable, itemOf } from '@mt/core'
import type { Exchange } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_NOTE_COUNT,
  NOTES_ELEMENT_MAX_CHARS,
  createNotesSummaryTool,
  notesJsonSchema,
  notesSummaryTool,
  renderSummaryNotes,
  validateNotesJson,
} from '../../src/normalization/schema/summary.js'
import { exchangeOf } from '../exchange-helper.js'
import { CHAPTER, CHAPTER_TWO, installRouter, toolContext } from './mock-router.js'
import type { MockRouter } from './mock-router.js'

let router: MockRouter | undefined

afterEach(() => {
  router?.restore()
  router = undefined
})

const NOTES_REPLY = [
  '- Sir Aldric rides out of Thornhaven at dawn with his grey mare.',
  '- The road into the Darkwood narrows as the trees close in.',
  '- Aldric counts his coins and thinks of the Duke’s tribunal.',
].join('\n')

function envelopeOf(item: string, fields: Record<string, unknown> = {}): Exchange<string> {
  return exchangeOf(item, fields)
}

describe('createNotesSummaryTool (LLM summary notes)', () => {
  it('stores the bullet notes and the rendered block', async () => {
    router = installRouter([NOTES_REPLY])

    const result = await notesSummaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(itemOf(result)).toBe(CHAPTER)
    expect(getVariable(result, 'summaryNotes')).toEqual([
      'Sir Aldric rides out of Thornhaven at dawn with his grey mare.',
      'The road into the Darkwood narrows as the trees close in.',
      'Aldric counts his coins and thinks of the Duke’s tribunal.',
    ])
    expect(getVariable(result, 'summary')).toBe(NOTES_REPLY)
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 1,
      fallbackUsed: false,
    })
  })

  it('prompts with the bundled md prompts, count rendered into the user turn', async () => {
    router = installRouter([NOTES_REPLY])

    await createNotesSummaryTool({ count: 3 }).invoke(envelopeOf(CHAPTER), toolContext())

    const system = router.calls[0]?.messages[0]?.content ?? ''
    const user = router.lastPrompt()
    expect(system).toContain('Web Novel Summary Notes Generator')
    expect(system).toContain('Each item must start with a dash')
    expect(system).toContain('Input format (plain mode)')
    expect(system).toContain('Output contract (bullet-list mode)')
    expect(user).toContain('exactly 3** plain text summary notes')
    expect(user).toContain('<context>')
    expect(user).toContain('Sir Aldric rode out of Thornhaven at dawn')
    expect(user).not.toContain('{{count}}')
    expect(user).not.toContain('{{text}}')
  })

  it('defaults to DEFAULT_NOTE_COUNT in the prompt', async () => {
    router = installRouter([NOTES_REPLY])

    await notesSummaryTool.invoke(envelopeOf(CHAPTER), toolContext())

    expect(router.lastPrompt()).toContain(`exactly ${DEFAULT_NOTE_COUNT}`)
  })

  it('accepts a fenced answer', async () => {
    router = installRouter([`\`\`\`\n${NOTES_REPLY}\n\`\`\``])

    const result = await createNotesSummaryTool({ count: 3 }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect((getVariable(result, 'summaryNotes') as string[]).length).toBe(3)
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({ attempts: 1 })
  })

  it('retries when a line is not a "- " bullet', async () => {
    router = installRouter(['Aldric rides out. He thinks of the tribunal.', NOTES_REPLY])

    const result = await createNotesSummaryTool({ count: 3 }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 2,
      fallbackUsed: false,
    })
    expect(router.lastPrompt()).toContain("every line must be a '- ' bullet")
  })

  it('drops notes beyond the requested count', async () => {
    router = installRouter([`${NOTES_REPLY}\n- Fourth note that was not asked for.`])

    const result = await createNotesSummaryTool({ count: 3 }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotes')).toHaveLength(3)
  })

  it('falls back to the chapter lead sentences when the router fails', async () => {
    router = installRouter([{ status: 503, body: 'router unavailable' }])

    const result = await createNotesSummaryTool({ count: 2 }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotes')).toEqual([
      'Sir Aldric rode out of Thornhaven at dawn, alone except for his grey mare.',
      'The road into the Darkwood narrowed until the trees closed in like witnesses.',
    ])
    expect(getVariable(result, 'summary')).toBe(
      renderSummaryNotes(getVariable(result, 'summaryNotes') as string[]),
    )
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 3,
      fallbackUsed: true,
    })
  })

  it('keeps one note set per item when batching', async () => {
    router = installRouter([NOTES_REPLY, '- Second chapter opens with an ambush in the Darkwood.'])

    const result = await createNotesSummaryTool({ count: 3 }).invoke(
      createExchange(CHAPTER, {
        id: 'ex-test',
        meta: {},
        variables: [],
        items: [CHAPTER, CHAPTER_TWO],
      }),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotes')).toHaveLength(3)
    expect(getVariable(result, 'summaryNotesByItem')).toHaveLength(2)
    expect((getVariable(result, 'summaryNotesByItem') as string[][])[1]).toEqual([
      'Second chapter opens with an ambush in the Darkwood.',
    ])
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 2,
      fallbackUsed: false,
    })
  })

  it('takes the user prompt from meta and still renders count / text', async () => {
    router = installRouter([NOTES_REPLY])

    await createNotesSummaryTool({ count: 3 }).invoke(
      envelopeOf(CHAPTER, { summaryNotesPrompt: 'Notes for {{title}} ({{count}}):\n{{text}}' }),
      toolContext(),
    )

    expect(router.lastPrompt()).toContain('Notes for Chapter 1: The Road from Thornhaven (3):')
  })

  it('leaves an existing summary untouched when nothing can be extracted', async () => {
    router = installRouter([{ status: 503, body: 'router unavailable' }])
    const empty = '# Chapter 9\n\n```\ncode only\n```'

    const result = await notesSummaryTool.invoke(
      envelopeOf(empty, { summary: 'earlier summary' }),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotes')).toEqual([])
    expect(getVariable(result, 'summary')).toBe('earlier summary')
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({ fallbackUsed: true })
  })
})

const FUSED_NOTE =
  'Emeka called Cormac, who advised him to choose between being a witness or a dead man.,' +
  'Emeka explained that Cormac took the Pelargic out while he went into a skiff.,' +
  'Cormac told Nadia and Emeka that the boy had gone out with him and fallen.'

function cleanNotes(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `Note ${index + 1} records one chapter fact.`)
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

describe('summary notes json format', () => {
  it('sends the strict notes schema and returns the clean notes in order', async () => {
    const notes = cleanNotes(15)
    router = installRouter([JSON.stringify({ notes })])

    const result = await createNotesSummaryTool({ count: 15, notesFormat: 'json' }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect(router.calls[0]?.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'summary_notes', strict: true, schema: notesJsonSchema(15) },
    })
    expect(getVariable(result, 'summaryNotes')).toEqual(notes)
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 1,
      fallbackUsed: false,
    })
  })

  it('renders the json contract, not the bullet-list contract, in json mode', async () => {
    router = installRouter([JSON.stringify({ notes: cleanNotes(3) })])

    await createNotesSummaryTool({ count: 3, notesFormat: 'json' }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    const system = router.calls[0]?.messages[0]?.content ?? ''
    expect(system).toContain('## Output contract (JSON notes mode)')
    expect(system).toContain('{"notes"')
    expect(system).not.toContain('## Output contract (bullet-list mode)')
  })

  it('renders the json contract after the summary.system bullet example', async () => {
    router = installRouter([JSON.stringify({ notes: cleanNotes(3) })])

    await createNotesSummaryTool({ count: 3, notesFormat: 'json' }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    const system = router.calls[0]?.messages[0]?.content ?? ''
    const bulletExample = system.indexOf('Example of Output (Plain Text Summary Notes)')
    const jsonContract = system.indexOf('## Output contract (JSON notes mode)')
    expect(bulletExample).toBeGreaterThanOrEqual(0)
    expect(jsonContract).toBeGreaterThan(bulletExample)
  })

  it('rejects a bullet-line reply in json mode with a named reason', async () => {
    router = installRouter([NOTES_REPLY, JSON.stringify({ notes: cleanNotes(3) })])

    const result = await createNotesSummaryTool({ count: 3, notesFormat: 'json' }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 2,
      fallbackUsed: false,
    })
    expect(router.lastPrompt()).toContain('the answer is not valid JSON')
  })

  it('rejects the measured fused element, naming the fusion', () => {
    const notes = [FUSED_NOTE, ...cleanNotes(14)]
    const result = validateNotesJson(JSON.stringify({ notes }), 15)

    expect(result).toMatchObject({ ok: false })
    expect(result.ok ? '' : result.reason).toContain("fuses several notes with the '.,' separator")
  })

  it('rejects a clean element over the length limit, naming the length', () => {
    const long = 'a'.repeat(NOTES_ELEMENT_MAX_CHARS + 1)
    const result = validateNotesJson(JSON.stringify({ notes: [long] }), 1)

    expect(result).toMatchObject({ ok: false })
    expect(result.ok ? '' : result.reason).toContain(`${NOTES_ELEMENT_MAX_CHARS + 1} characters`)
    expect(result.ok ? '' : result.reason).toContain(`${NOTES_ELEMENT_MAX_CHARS}-character limit`)
  })

  it('rejects a 14-element reply for count 15', () => {
    const result = validateNotesJson(JSON.stringify({ notes: cleanNotes(14) }), 15)

    expect(result).toEqual({ ok: false, reason: 'expected 15 notes, got 14' })
  })

  it('never renders the fused element: retries end at the heuristic fallback', async () => {
    const fusedReply = JSON.stringify({ notes: [FUSED_NOTE, ...cleanNotes(14)] })
    router = installRouter([fusedReply])

    const result = await createNotesSummaryTool({ count: 15, notesFormat: 'json' }).invoke(
      envelopeOf(CHAPTER),
      toolContext(),
    )

    const notes = getVariable(result, 'summaryNotes') as string[]
    expect(notes.length).toBeLessThan(15)
    expect(notes.some((note) => note.includes('Emeka called Cormac'))).toBe(false)
    expect(getVariable(result, 'summary')).toBe(renderSummaryNotes(notes))
    expect(getVariable(result, 'summaryNotesLlm')).toMatchObject({
      attempts: 3,
      fallbackUsed: true,
    })
    const retryPrompts = router.calls.map((call) => call.messages.at(-1)?.content ?? '')
    expect(retryPrompts.some((prompt) => prompt.includes('fuses several notes'))).toBe(true)
  })

  it('keeps the default bullets prompt render byte-identical', async () => {
    router = installRouter([NOTES_REPLY])

    await createNotesSummaryTool({ count: 3 }).invoke(envelopeOf(CHAPTER), toolContext())

    const system = router.calls[0]?.messages[0]?.content ?? ''
    const user = router.lastPrompt()
    expect({ length: system.length, sha256: sha256(system) }).toEqual({
      length: 4934,
      sha256: '4b152757b94b335af68e8e5f505feb2cf9a9adbda2f5154662166c62146e03d2',
    })
    expect({ length: user.length, sha256: sha256(user) }).toEqual({
      length: 993,
      sha256: '8a2493d2f942bb081b78941ec623f4f371b9442d973a2f06b9ca7960180f83eb',
    })
  })
})
