import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BATCH_MEMBERS_VARIABLE,
  MD_OUTPUTS_VARIABLE,
  createExchange,
  getVariable,
  itemOf,
  setVariable,
} from '@mt/core'
import type { MdOutputEntry, ToolContext } from '@mt/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type SplitUnit,
  VAR_SPLIT_UNIT,
  baseTitleOf,
  createSplitChapterTool,
  normalizedChapterFrontmatter,
  partTitleOf,
  planSplit,
  readStats,
  rewriteHeading,
  writeSplitOutputs,
} from './chapter-split.js'

const CTX = { run: { global: { env: {}, settings: {} } } } as unknown as ToolContext

function ctxWith(root: string, uris: Record<string, string> = {}): ToolContext {
  return {
    run: { global: { env: {}, project: { name: 'test', root }, settings: { uris } } },
  } as unknown as ToolContext
}

function writeStatsAt(dir: string, threshold: number): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'stats.json')
  writeFileSync(file, JSON.stringify({ book: { threshold } }))
  return file
}

const LARGE = [
  '# Chapter One',
  '',
  ...Array.from({ length: 8 }, (_, index) => [
    `Paragraph ${index + 1} opens with a long descriptive line that carries real weight.`,
    `Paragraph ${index + 1} closes with another long reflective line to add more bulk.`,
  ]).flatMap((lines) => [...lines, '']),
].join('\n')

const CHAPTER_ONE = '# Chapter 1: Salt Row\n\nA.\n'

const tempDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-chapter-split-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function unit(orig: number, title: string, parts: string[]): SplitUnit {
  return { orig, title, parts }
}

describe('titles', () => {
  it('strips the chapter prefix and falls back to the verbatim heading', () => {
    expect(baseTitleOf('Chapter 3: Salt Row')).toBe('Salt Row')
    expect(baseTitleOf('Chapter 4 - Ash')).toBe('Ash')
    expect(baseTitleOf('Prologue')).toBe('Prologue')
  })

  it('only adds the part suffix when the chapter was split', () => {
    expect(partTitleOf('Salt Row', 7, 1, 1)).toBe('Chapter 7: Salt Row')
    expect(partTitleOf('Salt Row', 7, 2, 3)).toBe('Chapter 7: Salt Row (part 2/3)')
  })

  it('rewrites the single H1 and rejects a document without one', () => {
    expect(rewriteHeading(CHAPTER_ONE, 'Chapter 9: Salt Row')).toBe('# Chapter 9: Salt Row\n\nA.\n')
    expect(() => rewriteHeading('no heading\n', 'x')).toThrow(/without an H1 heading/)
  })
})

describe('planSplit', () => {
  it('renumbers the book sequentially and keeps every part range contiguous', () => {
    const plan = planSplit([
      unit(2, 'Chapter 4: Ash', ['# Chapter 4: Ash\n\nC.\n']),
      unit(1, 'Chapter 3: Salt Row', [
        '# Chapter 3: Salt Row\n\nA.\n',
        '# Chapter 3: Salt Row\n\nB.\n',
      ]),
    ])
    expect(plan.split).toBe(true)
    expect(plan.map).toEqual({
      '1': { orig: 1, part: 1, of: 2 },
      '2': { orig: 1, part: 2, of: 2 },
      '3': { orig: 2, part: 1, of: 1 },
    })
    expect(plan.files.map((file) => file.id)).toEqual([1, 2, 3])
    expect(plan.files[0]?.markdown).toContain('# Chapter 1: Salt Row (part 1/2)')
    expect(plan.files[2]?.markdown).toContain('# Chapter 3: Ash')
  })

  it('opens every normalized chapter with number, language and title frontmatter', () => {
    const plan = planSplit([
      unit(1, 'Chapter 3: Salt Row', [
        '# Chapter 3: Salt Row\n\nA.\n',
        '# Chapter 3: Salt Row\n\nB.\n',
      ]),
    ])
    const [first, second] = plan.files
    expect(first?.markdown).toBe(
      [
        '---',
        'number: 1',
        'language: en',
        'title: "Chapter 1: Salt Row (part 1/2)"',
        '---',
        '# Chapter 1: Salt Row (part 1/2)',
        '',
        'A.',
        '',
      ].join('\n'),
    )
    expect(second?.markdown.split('\n').slice(0, 5)).toEqual([
      '---',
      'number: 2',
      'language: en',
      'title: "Chapter 2: Salt Row (part 2/2)"',
      '---',
    ])
  })

  it('always emits the full book in the identity case', () => {
    const plan = planSplit([unit(1, 'Chapter 1: A', ['# Chapter 1: A\n\nX.\n'])])
    expect(plan.split).toBe(false)
    expect(plan.files).toEqual([
      {
        id: 1,
        markdown: `${normalizedChapterFrontmatter(1, 'Chapter 1: A')}\n# Chapter 1: A\n\nX.\n`,
      },
    ])
    expect(plan.map).toEqual({ '1': { orig: 1, part: 1, of: 1 } })
  })
})

describe('readStats', () => {
  it('reads a stats artefact with a numeric threshold', () => {
    const dir = tempDir()
    const file = join(dir, 'stats.json')
    writeFileSync(file, JSON.stringify({ book: { threshold: 120.7 } }))
    expect(readStats(file).book.threshold).toBe(120.7)
  })

  it('fails loudly when the threshold is missing', () => {
    const dir = tempDir()
    const file = join(dir, 'stats.json')
    writeFileSync(file, JSON.stringify({ book: {} }))
    expect(() => readStats(file)).toThrow(/has no numeric book.threshold/)
  })
})

describe('createSplitChapterTool', () => {
  it('splits a chapter above the stats threshold and records the split unit', async () => {
    const dir = tempDir()
    const stats = join(dir, 'stats.json')
    writeFileSync(stats, JSON.stringify({ book: { threshold: 120 } }))
    const tool = createSplitChapterTool({ statsPath: stats })
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 3 } }), CTX)
    const recorded = getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)
    expect(recorded?.orig).toBe(3)
    expect(recorded?.title).toBe('Chapter One')
    expect(recorded?.parts.length ?? 0).toBeGreaterThan(1)
    expect(itemOf(out)).toEqual(recorded?.parts)
  })

  it('resolves a thunk lazily at the first invoke', async () => {
    const dir = tempDir()
    const stats = join(dir, 'stats.json')
    writeFileSync(stats, JSON.stringify({ book: { threshold: 10_000 } }))
    let calls = 0
    const tool = createSplitChapterTool({
      statsPath: () => {
        calls += 1
        return stats
      },
    })
    expect(calls).toBe(0)
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 1 } }), CTX)
    expect(calls).toBe(1)
    expect(itemOf(out)).toEqual([LARGE])
  })

  it('resolves the default @schema artefact from mt.json uris and project.root', async () => {
    const root = tempDir()
    writeStatsAt(join(root, 'chapters', 'schema'), 120)
    const tool = createSplitChapterTool()
    const out = await tool.invoke(
      createExchange(LARGE, { meta: { chapterNum: 3 } }),
      ctxWith(root, { schema: 'md://./chapters/schema' }),
    )
    const recorded = getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)
    expect(recorded?.parts.length ?? 0).toBeGreaterThan(1)
    expect(itemOf(out)).toEqual(recorded?.parts)
  })

  it('resolves a URI host when the stats URI has no path', async () => {
    const root = tempDir()
    writeStatsAt(join(root, 'schema'), 120)
    const tool = createSplitChapterTool({ statsUri: 'md://schema' })
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 3 } }), ctxWith(root))
    expect(getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)?.parts.length ?? 0).toBeGreaterThan(1)
  })

  it('honours the statsUri override over the @schema alias', async () => {
    const root = tempDir()
    writeStatsAt(join(root, 'custom'), 120)
    const tool = createSplitChapterTool({ statsUri: 'md://./custom' })
    const out = await tool.invoke(
      createExchange(LARGE, { meta: { chapterNum: 3 } }),
      ctxWith(root, { schema: 'md://./missing' }),
    )
    expect(getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)?.parts.length ?? 0).toBeGreaterThan(1)
  })

  it('lets statsPath win over statsUri', async () => {
    const dir = tempDir()
    const stats = join(dir, 'stats.json')
    writeFileSync(stats, JSON.stringify({ book: { threshold: 10_000 } }))
    let calls = 0
    const tool = createSplitChapterTool({
      statsPath: () => {
        calls += 1
        return stats
      },
      statsUri: 'md://./missing',
    })
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 1 } }), ctxWith(dir))
    expect(calls).toBe(1)
    expect(itemOf(out)).toEqual([LARGE])
  })

  it('throws an actionable error when the stats alias is missing', async () => {
    const root = tempDir()
    const tool = createSplitChapterTool()
    await expect(
      tool.invoke(createExchange(LARGE, { meta: { chapterNum: 1 } }), ctxWith(root)),
    ).rejects.toThrow(/cannot resolve stats URI '@schema'.*statsUri \/ statsPath/)
  })

  it('anchors a md:// relative stats path at project.root, not process.cwd()', async () => {
    const root = tempDir()
    writeStatsAt(join(root, 'deep', 'schema'), 120)
    const tool = createSplitChapterTool({ statsUri: 'md://./deep/schema' })
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 3 } }), ctxWith(root))
    expect(getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)?.parts.length ?? 0).toBeGreaterThan(1)
  })

  it('uses the path as the file when it already names a json artefact', async () => {
    const root = tempDir()
    const dir = join(root, 'schema')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'book-stats.json')
    writeFileSync(file, JSON.stringify({ book: { threshold: 120 } }))
    const tool = createSplitChapterTool({ statsUri: file })
    const out = await tool.invoke(createExchange(LARGE, { meta: { chapterNum: 3 } }), ctxWith(root))
    expect(getVariable<SplitUnit>(out, VAR_SPLIT_UNIT)?.parts.length ?? 0).toBeGreaterThan(1)
  })
})

describe('writeSplitOutputs', () => {
  it('emits the full renumbered book as normalized chapters', async () => {
    const members = [
      setVariable(
        createExchange(LARGE),
        VAR_SPLIT_UNIT,
        unit(1, 'Chapter 3: Salt Row', [
          '# Chapter 3: Salt Row\n\nA.\n',
          '# Chapter 3: Salt Row\n\nB.\n',
        ]),
      ),
      setVariable(
        createExchange(LARGE),
        VAR_SPLIT_UNIT,
        unit(2, 'Chapter 4: Ash', ['# Chapter 4: Ash\n\nC.\n']),
      ),
    ]
    const batch = setVariable(createExchange<unknown[]>([LARGE, LARGE]), BATCH_MEMBERS_VARIABLE, {
      members,
      base: [],
    })
    const out = await writeSplitOutputs.invoke(batch, CTX)
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    expect(outputs.map((entry) => `${entry.subdir}/${entry.filename}`)).toEqual([
      'normalized/chapter1.md',
      'normalized/chapter2.md',
      'normalized/chapter3.md',
    ])
    expect(outputs[0]?.content.startsWith('---\nnumber: 1\nlanguage: en\n')).toBe(true)
    expect(outputs[0]?.content).toContain('# Chapter 1: Salt Row (part 1/2)')
    expect(outputs[2]?.content).toContain('# Chapter 3: Ash')
  })

  it('emits the renumbered identity book when nothing was split', async () => {
    const members = [
      setVariable(
        createExchange(LARGE),
        VAR_SPLIT_UNIT,
        unit(1, 'Chapter 1: A', ['# Chapter 1: A\n\nX.\n']),
      ),
    ]
    const batch = setVariable(createExchange<unknown[]>([LARGE]), BATCH_MEMBERS_VARIABLE, {
      members,
      base: [],
    })
    const out = await writeSplitOutputs.invoke(batch, CTX)
    const outputs = getVariable<MdOutputEntry[]>(out, MD_OUTPUTS_VARIABLE) ?? []
    expect(outputs).toHaveLength(1)
    expect(outputs[0]).toMatchObject({ subdir: 'normalized', filename: 'chapter1.md' })
    expect(outputs[0]?.content).toBe(
      `${normalizedChapterFrontmatter(1, 'Chapter 1: A')}\n# Chapter 1: A\n\nX.\n`,
    )
  })

  it('throws when the split stage did not run', async () => {
    const batch = setVariable(createExchange<unknown[]>([]), BATCH_MEMBERS_VARIABLE, {
      members: [],
      base: [],
    })
    await expect(writeSplitOutputs.invoke(batch, CTX)).rejects.toThrow(/no chapter units/)
  })
})
