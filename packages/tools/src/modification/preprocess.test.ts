import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Exchange, MdOutputEntry, ToolContext } from '@mt/core'
import {
  MD_OUTPUTS_VARIABLE,
  createExchange,
  getVariable,
  itemOf,
  setVariable,
  withBatchMembers,
  withMeta,
} from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inferRuGrammar } from '../normalization/ru-grammar.js'
import type { Glossary, GlossaryTerm } from '../normalization/term-tagger.js'
import {
  type PreprocessReport,
  type PreprocessRow,
  VAR_PREPROCESS_ROW,
  applyPreprocessRow,
  createPreprocessChapterTool,
  createWritePreprocessReport,
  digitMultiset,
  genderPins,
  pinnedGender,
  serializePreprocessReport,
} from './preprocess.js'

let root: string

function qualityPath(): string {
  return join(root, 'chapters', 'schema', 'quality.json')
}

function writeQuality(value: unknown): void {
  mkdirSync(join(root, 'chapters', 'schema'), { recursive: true })
  writeFileSync(qualityPath(), JSON.stringify(value), 'utf-8')
}

const logger = { debug() {}, info() {}, warn() {}, error() {} }

function ctxFor(settings: Record<string, unknown>, env: Record<string, string> = {}): ToolContext {
  return {
    run: {
      global: { project: { root }, settings, env },
      logger,
    },
  } as unknown as ToolContext
}

function batchPackage(members: Exchange<unknown>[]): Exchange<unknown> {
  return withBatchMembers(
    createExchange(
      members.map((member) => itemOf(member)),
      { items: members.map((member) => itemOf(member)) },
    ),
    members,
  ) as Exchange<unknown>
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mt-tools-preprocess-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('createPreprocessChapterTool', () => {
  it('passes a passing chapter through without resolving the LLM', async () => {
    writeQuality({ verdict: 'preprocess', chapters: [{ n: 1, pass: true }] })
    const tool = createPreprocessChapterTool({
      llm: () => {
        throw new Error('llm must not be resolved for a passing chapter')
      },
    })
    const env = withMeta(createExchange('passing chapter'), { chapterNum: 1 })
    const out = await tool.invoke(env, ctxFor({ 'gates.preprocess.artifact': qualityPath() }))

    expect(itemOf(out)).toBe('passing chapter')
    const row = getVariable<PreprocessRow>(out, VAR_PREPROCESS_ROW)
    expect(row).toMatchObject({
      n: 1,
      text: 'passing chapter',
      llmFixed: false,
      linesChanged: 0,
      digitsEqual: true,
      calls: 0,
    })
  })

  it('reads gender pins from chapters/glossary.json when glossaryUri is set', async () => {
    writeQuality({ verdict: 'preprocess', chapters: [{ n: 1, pass: false }] })
    mkdirSync(join(root, 'chapters'), { recursive: true })
    writeFileSync(
      join(root, 'chapters', 'glossary.json'),
      JSON.stringify({
        terms: [
          {
            id: 'nadia',
            term: 'Nadia',
            type: 'character',
            count: 1,
            firstChapter: 1,
            ru: null,
            aliases: [],
            ruGrammar: inferRuGrammar('Надя'),
          },
        ],
      }),
    )
    let systemPrompt = ''
    const tool = createPreprocessChapterTool({
      glossaryUri: '@chapters',
      llm: () => ({
        call: async (input) => {
          systemPrompt = input.systemPrompt ?? ''
          return {
            content: input.messages[0]?.content ?? '',
            model: 'mock',
            tokens: 0,
            promptTokens: 0,
            completionTokens: 0,
          }
        },
      }),
    })
    const env = withMeta(createExchange('Nadia walked in.'), { chapterNum: 1 })
    const out = await tool.invoke(
      env,
      ctxFor({
        'gates.preprocess.artifact': qualityPath(),
        uris: { chapters: 'md://./chapters' },
      }),
    )

    expect(systemPrompt).toContain('- Nadia: female (f)')
    expect(getVariable<PreprocessRow>(out, VAR_PREPROCESS_ROW)?.llmFixed).toBe(true)
  })

  it('throws the core resolution-chain error when the gate has no artifact config', async () => {
    const tool = createPreprocessChapterTool({ gate: 'unconfigured-gate' })
    const env = withMeta(createExchange('chapter'), { chapterNum: 1 })
    await expect(tool.invoke(env, ctxFor({}))).rejects.toThrow(
      /Gate 'unconfigured-gate': no artifact configured/,
    )
  })
})

describe('createWritePreprocessReport', () => {
  it('writes verdict and forced from the gate artifact over the batch rows', async () => {
    writeQuality({ verdict: 'preprocess', chapters: [{ n: 1, pass: false }] })
    const members = [
      setVariable(withMeta(createExchange('chapter one'), { chapterNum: 1 }), VAR_PREPROCESS_ROW, {
        n: 1,
        text: 'chapter one',
        llmFixed: true,
        linesChanged: 2,
        digitsEqual: true,
        calls: 1,
      } satisfies PreprocessRow),
      setVariable(withMeta(createExchange('chapter two'), { chapterNum: 2 }), VAR_PREPROCESS_ROW, {
        n: 2,
        text: 'chapter two',
        llmFixed: false,
        linesChanged: 0,
        digitsEqual: true,
        calls: 0,
      } satisfies PreprocessRow),
    ]

    const out = await createWritePreprocessReport().invoke(
      batchPackage(members),
      ctxFor({
        'gates.preprocess.artifact': qualityPath(),
        'gates.preprocess.force': true,
      }),
    )
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    expect(outputs).toHaveLength(1)
    expect(outputs[0]).toMatchObject({
      name: 'preprocess-report',
      subdir: 'schema',
      filename: 'preprocess-report.json',
    })

    const parsed = JSON.parse(outputs[0]?.content ?? '{}') as PreprocessReport
    expect(parsed.verdict).toBe('preprocess')
    expect(parsed.forced).toBe(true)
    expect(parsed.chapters.map((chapter) => chapter.n)).toEqual([1, 2])
    expect(parsed.chapters[0]?.calls).toBe(1)
  })
})

describe('applyPreprocessRow', () => {
  it('replaces the item with the row text', async () => {
    const row: PreprocessRow = {
      n: 1,
      text: 'cleaned text',
      llmFixed: true,
      linesChanged: 1,
      digitsEqual: true,
      calls: 1,
    }
    const env = setVariable(createExchange('original text'), VAR_PREPROCESS_ROW, row)
    const out = await applyPreprocessRow.invoke(env, ctxFor({}))

    expect(itemOf(out)).toBe('cleaned text')
  })

  it('passes the item through when the row is absent', async () => {
    const out = await applyPreprocessRow.invoke(createExchange('original text'), ctxFor({}))

    expect(itemOf(out)).toBe('original text')
  })
})

describe('digitMultiset', () => {
  it('is order-independent and ignores non-digits', () => {
    expect(digitMultiset('a1 b2 c1')).toBe('112')
    expect(digitMultiset('21')).toBe(digitMultiset('12'))
    expect(digitMultiset('no digits')).toBe('')
  })
})

describe('serializePreprocessReport', () => {
  it('sorts chapters, fixes field order and appends one newline', () => {
    const report: PreprocessReport = {
      version: 1,
      verdict: 'preprocess',
      forced: false,
      chapters: [
        { n: 2, llmFixed: true, linesChanged: 3, digitsEqual: true, calls: 1 },
        { n: 1, llmFixed: false, linesChanged: 0, digitsEqual: true, calls: 0 },
      ],
    }
    const text = serializePreprocessReport(report)
    expect(text.endsWith('\n')).toBe(true)
    expect(text.endsWith('\n\n')).toBe(false)
    const parsed = JSON.parse(text) as PreprocessReport
    expect(parsed).toEqual({
      version: 1,
      verdict: 'preprocess',
      forced: false,
      chapters: [
        { n: 1, llmFixed: false, linesChanged: 0, digitsEqual: true, calls: 0 },
        { n: 2, llmFixed: true, linesChanged: 3, digitsEqual: true, calls: 1 },
      ],
    })
    expect(Object.keys(parsed.chapters[0] ?? {})).toEqual([
      'n',
      'llmFixed',
      'linesChanged',
      'digitsEqual',
      'calls',
    ])
  })
})

function termOf(overrides: Partial<GlossaryTerm>): GlossaryTerm {
  return {
    id: 'nadia',
    term: 'Nadia',
    type: 'character',
    count: 1,
    firstChapter: 1,
    ru: null,
    aliases: [],
    ...overrides,
  }
}

describe('genderPins / pinnedGender', () => {
  it('pins the gender of a character present in the chapter', () => {
    const glossary: Glossary = { terms: [termOf({ ruGrammar: inferRuGrammar('Надя') })] }
    const pins = genderPins(glossary, 1, 'Nadia walked in.')
    expect(pins).toEqual([{ term: 'Nadia', gender: 'f', label: 'female' }])
  })

  it('leaves characters without gender data out', () => {
    expect(genderPins({ terms: [termOf({})] }, 1, 'Nadia walked in.')).toEqual([])
  })

  it('omits characters that do not occur in the chapter text', () => {
    const glossary: Glossary = { terms: [termOf({ ruGrammar: inferRuGrammar('Надя') })] }
    expect(genderPins(glossary, 1, 'Someone else walked in.')).toEqual([])
  })

  it('takes the effective gender from genderTimeline at the chapter', () => {
    const term = termOf({
      ruGrammar: inferRuGrammar('Иван'),
      genderTimeline: [{ chapter: 3, value: 'f', evidence: { chapter: 3, quote: 'she' } }],
    })
    expect(pinnedGender(term, 2)).toBe('m')
    expect(pinnedGender(term, 3)).toBe('f')
  })
})
