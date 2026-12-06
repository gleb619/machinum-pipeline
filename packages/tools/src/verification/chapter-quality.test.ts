import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BATCH_MEMBERS_VARIABLE,
  MD_OUTPUTS_VARIABLE,
  type MdOutputEntry,
  type ToolContext,
  createExchange,
  getVariable,
  setVariable,
} from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type ChapterQuality,
  type ChapterQualityFields,
  THRESHOLDS,
  VAR_CHAPTER_QUALITY,
  analyzeChapter,
  buildQuality,
  buildQualitySignals,
  createCollectChapterQuality,
  createWriteQualityTool,
  flawedQuoteParagraph,
  foreignScriptPct,
  isProperNoun,
  leakLines,
  quotePct,
  readChapterQualityFields,
  readQualitySignals,
  serializeQuality,
  serializeQualitySignals,
  writeChapterQualityFields,
} from './chapter-quality.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function qualityContext(root: string, overrides: Record<string, unknown> = {}): ToolContext {
  return {
    run: {
      global: {
        project: { name: 'quality-test', root },
        settings: {
          uris: {
            schema: 'md://./schema',
            chapters: 'md://./chapters',
            normalized: 'md://./chapters/normalized',
          },
          ...overrides,
        },
        env: {},
      },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    },
  } as unknown as ToolContext
}

function chapter(n: number, overrides: Partial<ChapterQuality> = {}): ChapterQuality {
  return {
    n,
    per1kTypos: 0,
    forbidden: 0,
    structure: 0,
    leaks: 0,
    foreignPct: 0,
    quotePct: 0,
    tokPerWord: 1.5,
    pass: true,
    reasons: [],
    ...overrides,
  }
}

describe('pure quality signals', () => {
  it('counts only non-Latin letters as foreign script', () => {
    expect(foreignScriptPct('hello world')).toBe(0)
    expect(foreignScriptPct('')).toBe(0)
    expect(foreignScriptPct('hello мир')).toBeCloseTo((3 / 8) * 100, 6)
    expect(foreignScriptPct('Привет')).toBeCloseTo(100, 6)
  })

  it('flags metadata, translator notes, URLs, markup and citations as leaks', () => {
    const text = [
      'Plain prose.',
      'TL;DR: summary',
      "Translator's note: keep this",
      'Source: archive',
      'https://example.com/x',
      '<b>bold</b>',
      'A citation [12].',
    ].join('\n')
    expect(leakLines(text)).toBe(6)
    expect(leakLines('Plain prose.\n\nMore prose.')).toBe(0)
  })

  it('detects unpaired curly quotes, odd straight quotes and broken dialogue', () => {
    expect(flawedQuoteParagraph('“A balanced sentence.”')).toBe(false)
    expect(flawedQuoteParagraph('“An unbalanced sentence.')).toBe(true)
    expect(flawedQuoteParagraph('He said "hello.')).toBe(true)
    expect(flawedQuoteParagraph('”A broken continuation.')).toBe(true)
    expect(flawedQuoteParagraph('"A one-line quote."')).toBe(false)
  })

  it('reports the share of flawed paragraphs', () => {
    expect(quotePct('“Good.”\n\n“Bad.')).toBe(50)
    expect(quotePct('')).toBe(0)
    expect(quotePct('“Good.”\n\n“Also good.”')).toBe(0)
  })
})

describe('duplicate paragraphs', { timeout: 30_000 }, () => {
  it('fails the structure signal when a paragraph repeats inside the chapter', async () => {
    const paragraph = 'The harbour was quiet and the boats were already out on the water.'
    const signals = await analyzeChapter(`# Chapter\n\n${paragraph}\n\n${paragraph}\n`)

    expect(signals.structure).toBe(1)
    expect(signals.pass).toBe(false)
    expect(signals.reasons).toContain('structure')
  })
})

describe('proper nouns', () => {
  it('matches names case-insensitively and ignores punctuation and possessives', () => {
    const names = new Set(['kestrel point', 'kestrel'])

    expect(isProperNoun('Kestrel', names)).toBe(true)
    expect(isProperNoun("Kestrel's", names)).toBe(true)
    expect(isProperNoun('kestrel,', names)).toBe(true)
    expect(isProperNoun('harbour', names)).toBe(false)
    expect(isProperNoun('', names)).toBe(false)
  })
})

describe('buildQuality', () => {
  it('passes a clean book and sorts chapters by n', () => {
    const artifact = buildQuality({
      chapters: [chapter(2), chapter(1)],
      source: 'md://book',
      ratioToMean: new Map([
        [1, 1],
        [2, 1],
      ]),
    })

    expect(artifact.verdict).toBe('translate')
    expect(artifact.summary).toEqual({ passRate: 1, hard: [] })
    expect(artifact.chapters.map((row) => row.n)).toEqual([1, 2])
    expect(artifact.thresholds).toEqual(THRESHOLDS)
  })

  it('sends the book to preprocess when a hard reason tripped', () => {
    const artifact = buildQuality({
      chapters: [chapter(1), chapter(2, { pass: false, reasons: ['leaks'], leaks: 1 })],
      source: 'md://book',
    })

    expect(artifact.verdict).toBe('preprocess')
    expect(artifact.summary.hard).toEqual([2])
    expect(artifact.summary.passRate).toBe(0.5)
  })

  it('fails the pass-rate gate on soft reasons', () => {
    const chapters = Array.from({ length: 10 }, (_, index) =>
      index < 8
        ? chapter(index + 1)
        : chapter(index + 1, { pass: false, reasons: ['typos'], per1kTypos: 10 }),
    )
    const artifact = buildQuality({ chapters, source: 'md://book' })

    expect(artifact.summary.hard).toEqual([])
    expect(artifact.summary.passRate).toBe(0.8)
    expect(artifact.verdict).toBe('preprocess')
  })

  it('applies threshold overrides and recomputes reasons from the signals', () => {
    const artifact = buildQuality({
      chapters: [chapter(1, { per1kTypos: 6, pass: false, reasons: ['typos'] })],
      source: 'md://book',
      thresholds: { typosPer1k: 10 },
    })

    expect(artifact.thresholds.typosPer1k).toBe(10)
    expect(artifact.chapters[0]?.pass).toBe(true)
    expect(artifact.chapters[0]?.reasons).toEqual([])
    expect(artifact.verdict).toBe('translate')
  })
})

describe('collectChapterQuality proper-noun memo', () => {
  it('resolves the names once per project context', async () => {
    let calls = 0
    const tool = createCollectChapterQuality({
      names: () => {
        calls++
        return new Set(['kestrel'])
      },
    })
    const ctxFor = (global: object) =>
      ({
        run: { global, logger: { debug() {}, info() {}, warn() {}, error() {} } },
      }) as unknown as ToolContext
    const input = () =>
      setVariable(
        createExchange('# Chapter\n\nKestrel flies.', { meta: { chapterNum: 1 } }),
        'lang',
        'en',
      )

    const project = { env: {}, settings: {} }
    await tool.invoke(input(), ctxFor(project))
    await tool.invoke(input(), ctxFor(project))
    expect(calls).toBe(1)

    await tool.invoke(input(), ctxFor({ env: {}, settings: {} }))
    expect(calls).toBe(2)
  })
})

describe('collectChapterQuality chapter-directory names', () => {
  it('loads the corpus from the project root and suppresses a proper-noun typo', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-names-'))
    tempDirs.push(root)
    mkdirSync(join(root, 'chapters'), { recursive: true })
    writeFileSync(
      join(root, 'chapters', 'glossary.json'),
      JSON.stringify({ terms: [{ term: 'Zarnak' }] }),
    )
    const ctx = qualityContext(root)
    const markdown = '# Chapter\n\nZarnak arrived.'
    const measure = async (tool: ReturnType<typeof createCollectChapterQuality>) =>
      getVariable<ChapterQuality>(
        await tool.invoke(createExchange(markdown, { meta: { chapterNum: 1 } }), ctx),
        VAR_CHAPTER_QUALITY,
      )

    expect(
      (await measure(createCollectChapterQuality({ names: () => new Set() })))?.per1kTypos,
    ).toBeGreaterThan(0)
    expect((await measure(createCollectChapterQuality()))?.per1kTypos).toBe(0)
    expect(
      (await measure(createCollectChapterQuality({ names: { chaptersUri: '@chapters' } })))
        ?.per1kTypos,
    ).toBe(0)
  })
})

describe('collectChapterQuality previous sidecar', () => {
  it('merges the phase-01 length fields into the measured row', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-previous-'))
    tempDirs.push(root)
    mkdirSync(join(root, 'schema'), { recursive: true })
    writeFileSync(
      join(root, 'schema', 'quality-signals.json'),
      serializeQualitySignals(
        buildQualitySignals([{ n: 2, bodyChars: 123, words: 45, ratioToMean: 1.25 }], 'md://book'),
      ),
    )
    const tool = createCollectChapterQuality({
      typos: false,
      previous: { signalsUri: '@schema' },
    })
    const out = await tool.invoke(
      createExchange('# Chapter\n\nOne two three.', { meta: { chapterNum: 2 } }),
      qualityContext(root),
    )

    expect(getVariable<ChapterQuality>(out, VAR_CHAPTER_QUALITY)).toMatchObject({
      n: 2,
      bodyChars: 123,
      words: 45,
      ratioToMean: 1.25,
    })
  })
})

function measuredMember(n: number, fields: ChapterQualityFields = FIELDS) {
  return setVariable(
    createExchange('# Chapter\n\nBody.', { meta: { chapterNum: n } }),
    VAR_CHAPTER_QUALITY,
    {
      n,
      ...fields,
    },
  )
}

describe('writeQuality source option', () => {
  it('expands a URI alias string at invoke time', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [measuredMember(1)],
      base: [],
    })
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-source-'))
    tempDirs.push(root)
    const out = await createWriteQualityTool({ source: '@normalized' }).invoke(
      batch,
      qualityContext(root),
    )
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    const quality = outputs.find((entry) => entry.filename === 'quality.json')

    expect(JSON.parse(quality?.content ?? '{}').source).toBe('md://./chapters/normalized')
  })
})

describe('writeQuality defaults', () => {
  it('uses @normalized as the source and never rewrites a chapter', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [measuredMember(1)],
      base: [],
    })
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-default-'))
    tempDirs.push(root)
    const out = await createWriteQualityTool().invoke(batch, qualityContext(root))
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    const quality = outputs.find((entry) => entry.filename === 'quality.json')

    expect(JSON.parse(quality?.content ?? '{}').source).toBe('md://./chapters/normalized')
    expect(outputs.map((entry) => entry.filename)).toEqual(['quality.json'])
  })

  it('lets settings.constants.QUALITY_SOURCE_URI override the default source', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [measuredMember(1)],
      base: [],
    })
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-constant-'))
    tempDirs.push(root)
    const ctx = qualityContext(root, { 'constants.QUALITY_SOURCE_URI': '@schema' })
    const out = await createWriteQualityTool().invoke(batch, ctx)
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    const quality = outputs.find((entry) => entry.filename === 'quality.json')

    expect(JSON.parse(quality?.content ?? '{}').source).toBe('md://./schema')
  })
})

describe('serialization', () => {
  it('serializes a byte-stable artifact with a trailing newline', () => {
    const artifact = buildQuality({
      chapters: [chapter(1, { reasons: [] })],
      source: 'md://book',
    })
    const text = serializeQuality(artifact)

    expect(text.endsWith('\n')).toBe(true)
    expect(JSON.parse(text)).toEqual(artifact)
    expect(serializeQuality(artifact)).toBe(text)
  })

  it('keeps short chapter arrays inline', () => {
    const artifact = buildQuality({
      chapters: [chapter(1), chapter(2)],
      source: 'md://book',
    })
    expect(serializeQuality(artifact)).toContain('[\n')
    expect(serializeQuality({ ...artifact, chapters: [] })).not.toContain('"chapters": [\n')
  })
})

const CTX = {
  run: { global: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } },
} as unknown as ToolContext

const FIELDS: ChapterQualityFields = {
  words: 20,
  bodyChars: 100,
  ratioToMean: 1,
  per1kTypos: 0,
  forbidden: 0,
  structure: 0,
  leaks: 0,
  foreignPct: 0,
  quotePct: 0,
  tokPerWord: 1.5,
}

describe('quality frontmatter', () => {
  it('adds a quality block without touching the body', () => {
    const markdown = '# Chapter 1: Test\n\nBody line.\n'
    const out = writeChapterQualityFields(markdown, FIELDS)

    expect(out.startsWith('---\nquality:\n')).toBe(true)
    expect(out.endsWith('\n\n# Chapter 1: Test\n\nBody line.\n')).toBe(true)
    expect(readChapterQualityFields(out)).toEqual(FIELDS)
  })

  it('replaces its own block and preserves every other frontmatter key', () => {
    const source = '---\nnumber: 2\nseries: chapter2.md\n---\n\n# Chapter\n\nBody.\n'
    const first = writeChapterQualityFields(source, FIELDS)
    const second = writeChapterQualityFields(first, { ...FIELDS, per1kTypos: 3.5 })

    expect(second).toContain('number: 2')
    expect(second).toContain('series: chapter2.md')
    expect(second.match(/^quality:/gm)).toHaveLength(1)
    expect(readChapterQualityFields(second)?.per1kTypos).toBe(3.5)
    expect(second.endsWith('\n\n# Chapter\n\nBody.\n')).toBe(true)
    expect(writeChapterQualityFields(second, { ...FIELDS, per1kTypos: 3.5 })).toBe(second)
  })

  it('records length fields and the ratio when asked', async () => {
    const tool = createCollectChapterQuality({
      length: true,
      typos: false,
      ratioToMean: (chars) => chars / 100,
    })
    const markdown = '# Chapter\n\nOne two three.'
    const out = await tool.invoke(createExchange(markdown, { meta: { chapterNum: 2 } }), CTX)

    expect(getVariable<ChapterQuality>(out, VAR_CHAPTER_QUALITY)).toMatchObject({
      n: 2,
      words: 3,
      bodyChars: 15,
      ratioToMean: 0.15,
    })
  })

  it('reads ratioToMean from a statsUri once per run context', async () => {
    const setup = (mean: number): { root: string; stats: string } => {
      const root = mkdtempSync(join(tmpdir(), 'mt-quality-stats-'))
      tempDirs.push(root)
      mkdirSync(join(root, 'schema'), { recursive: true })
      const stats = join(root, 'schema', 'stats.json')
      writeFileSync(stats, JSON.stringify({ book: { mean, threshold: 100 } }))
      return { root, stats }
    }
    const first = setup(30)
    const second = setup(60)
    const tool = createCollectChapterQuality({
      length: true,
      typos: false,
      ratioToMean: { statsUri: '@schema' },
    })
    const firstCtx = qualityContext(first.root)
    const secondCtx = qualityContext(second.root)
    const markdown = '# Chapter\n\nOne two three.'
    const measure = async (ctx: ToolContext) =>
      getVariable<ChapterQuality>(
        await tool.invoke(createExchange(markdown, { meta: { chapterNum: 2 } }), ctx),
        VAR_CHAPTER_QUALITY,
      )

    expect((await measure(firstCtx))?.ratioToMean).toBe(0.5)
    expect((await measure(secondCtx))?.ratioToMean).toBe(0.25)
    writeFileSync(first.stats, JSON.stringify({ book: { mean: 10, threshold: 100 } }))
    expect((await measure(firstCtx))?.ratioToMean).toBe(0.5)
  })

  it('measures the same signals before and after a quality block exists', async () => {
    const tool = createCollectChapterQuality({ length: true, typos: false })
    const markdown = '# Chapter\n\nOne two three.'
    const tagged = writeChapterQualityFields(markdown, FIELDS)
    const measure = async (text: string) =>
      getVariable<ChapterQuality>(await tool.invoke(createExchange(text), CTX), VAR_CHAPTER_QUALITY)

    expect(await measure(tagged)).toEqual(await measure(markdown))
  })
})

describe('writeQuality from collected rows', () => {
  it('aggregates the chapterQuality rows and never rewrites a chapter', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [measuredMember(2), measuredMember(1)],
      base: [],
    })
    const tool = createWriteQualityTool({ source: () => 'chapter://./chapters/normalized' })

    const out = await tool.invoke(batch, CTX)
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    const quality = outputs.find((entry) => entry.filename === 'quality.json')

    expect(JSON.parse(quality?.content ?? '{}').chapters).toEqual([
      expect.objectContaining({ n: 1, pass: true, reasons: [] }),
      expect.objectContaining({ n: 2, pass: true, reasons: [] }),
    ])
    expect(outputs.map((entry) => entry.filename)).toEqual(['quality.json'])
  })

  it('fails when the collect stage did not run', async () => {
    const member = createExchange('# Chapter 1\n\nBody.', { meta: { chapterNum: 1 } })
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [member],
      base: [],
    })
    const tool = createWriteQualityTool({ source: () => 'md://book' })

    await expect(tool.invoke(batch, CTX)).rejects.toThrow(/collect-chapter-quality/)
  })

  it('fails when the sidecar supplied no length fields', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [measuredMember(1, { per1kTypos: 0, tokPerWord: 1.5 })],
      base: [],
    })

    await expect(createWriteQualityTool().invoke(batch, CTX)).rejects.toThrow(
      /missing bodyChars\/ratioToMean/,
    )
  })
})

describe('quality signals sidecar', () => {
  it('serializes the rows deterministically, sorted by chapter number', () => {
    const artifact = buildQualitySignals(
      [
        { n: 2, ...FIELDS },
        { n: 1, ...FIELDS },
      ],
      'md://book',
    )

    expect(artifact.chapters.map((row) => row.n)).toEqual([1, 2])
    expect(serializeQualitySignals(artifact)).toBe(serializeQualitySignals(artifact))
    expect(serializeQualitySignals(artifact).endsWith('\n')).toBe(true)
  })

  it('reads a sidecar back, keyed by chapter number', () => {
    const root = mkdtempSync(join(tmpdir(), 'mt-quality-signals-'))
    tempDirs.push(root)
    const file = join(root, 'quality-signals.json')
    writeFileSync(
      file,
      serializeQualitySignals(
        buildQualitySignals(
          [
            { n: 1, ...FIELDS },
            { n: 2, ...FIELDS, per1kTypos: 4 },
          ],
          'md://book',
        ),
      ),
    )

    const rows = readQualitySignals(file)
    expect(rows.get(1)?.bodyChars).toBe(100)
    expect(rows.get(2)?.per1kTypos).toBe(4)
  })
})
