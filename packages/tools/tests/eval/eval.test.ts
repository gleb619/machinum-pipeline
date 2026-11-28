import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Glossary } from '../../src/normalization/term-tagger.js'
import {
  leakSourceName,
  mergeSlots,
  paragraphLines,
  rewrapSlot,
  slotPreservingMerge,
} from './merge-variants.js'
import { compareToBaseline, formatMetricTable, parseRecording, scoreRecording } from './score.js'
import type { BaselineTolerances, MetricRow, ScoreResult } from './score.js'

const evalDir = dirname(fileURLToPath(import.meta.url))
const fixturesDir = join(evalDir, 'fixtures')
const recordingsDir = join(evalDir, 'recordings')

/** Chapters scored offline, in `fixtures/chapter<N>.md` + `recordings/chapter<N>.jsonl`. */
const chapterNumbers = [1, 2, 3, 4, 5]
/**
 * Chapters at the size real books have (T253). `books/book2` runs 13-17 body lines per chapter
 * with paragraphs up to 624 chars, so a merge in a 3-4 slot fixture is a size error the
 * production run never makes: relative metrics move 4x further there than in a 16-line chapter.
 */
const productionChapters = [4, 5]

interface Baseline {
  tolerances: BaselineTolerances
  recorded: Record<string, Record<string, number>>
}

interface EvalCase {
  label: string
  en: string
  raw: string
  result: ScoreResult
}

function readBaseline(): Baseline {
  return JSON.parse(readFileSync(join(evalDir, 'baseline.json'), 'utf-8')) as Baseline
}

function readGlossary(): Glossary {
  return JSON.parse(readFileSync(join(fixturesDir, 'glossary.json'), 'utf-8')) as Glossary
}

function loadCases(): EvalCase[] {
  const glossary = readGlossary()
  return chapterNumbers.map((chapter) => {
    const label = `chapter${chapter}`
    const en = readFileSync(join(fixturesDir, `${label}.md`), 'utf-8').trim()
    const raw = readFileSync(join(recordingsDir, `${label}.jsonl`), 'utf-8')
    return { label, en, raw, result: scoreRecording(en, raw, glossary) }
  })
}

function loadCase(label: string): EvalCase {
  const found = loadCases().find((testCase) => testCase.label === label)
  if (!found) throw new Error(`no eval case for ${label}`)
  return found
}

/** Metrics the baseline reports as out of tolerance for one scored result. */
function violatingMetrics(result: ScoreResult): string[] {
  return compareToBaseline(result.metrics, readBaseline().tolerances).map(
    (violation) => violation.metric,
  )
}

function violationMessages(cases: readonly EvalCase[], baseline: Baseline): string[] {
  return cases.flatMap((testCase) =>
    compareToBaseline(testCase.result.metrics, baseline.tolerances).map(
      (violation) => `${testCase.label}: ${violation.message}`,
    ),
  )
}

function sourceParagraph(en: string, index: number): string {
  return en.split('\n').filter((line) => line.trim() !== '')[index] ?? ''
}

describe('translation eval harness', () => {
  it('prints the metric table', () => {
    const rows: MetricRow[] = loadCases().map((testCase) => ({
      label: testCase.label,
      metrics: testCase.result.metrics,
    }))
    process.stdout.write(`\n${formatMetricTable(rows)}\n`)
    expect(rows).toHaveLength(chapterNumbers.length)
  })

  it('offline recordings stay within every baseline tolerance', () => {
    const baseline = readBaseline()
    const cases = loadCases()
    expect(violationMessages(cases, baseline)).toEqual([])
  })

  it('every scored metric has a committed baseline tolerance', () => {
    const baseline = readBaseline()
    for (const testCase of loadCases()) {
      for (const metric of Object.keys(testCase.result.metrics)) {
        expect(baseline.tolerances, `${testCase.label}/${metric}`).toHaveProperty(metric)
      }
    }
  })

  it('rejects a dropped paragraph and names the offending metrics', () => {
    const baseline = readBaseline()
    const testCase = loadCases()[0]
    expect(testCase).toBeDefined()
    if (!testCase) return

    const recording = parseRecording(testCase.raw)
    recording.paragraphs.pop()
    const degraded = scoreRecording(testCase.en, JSON.stringify(recording), readGlossary())
    const violations = compareToBaseline(degraded.metrics, baseline.tolerances)
    const names = violations.map((violation) => violation.metric)

    expect(names).toContain('parityErrors')
    expect(names).toContain('parseFailureRate')
    expect(violations.map((violation) => violation.message).join('\n')).toMatch(/parityErrors/)
  })

  it('rejects an untranslated paragraph and names the offending metrics', () => {
    const baseline = readBaseline()
    const testCase = loadCases()[0]
    expect(testCase).toBeDefined()
    if (!testCase) return

    const recording = parseRecording(testCase.raw)
    recording.paragraphs[0] = sourceParagraph(testCase.en, 1)
    const degraded = scoreRecording(testCase.en, JSON.stringify(recording), readGlossary())
    const violations = compareToBaseline(degraded.metrics, baseline.tolerances)
    const names = violations.map((violation) => violation.metric)

    expect(names).toContain('untranslatedShare')
    expect(names).toContain('termConsistency')
    expect(violations.map((violation) => violation.message).join('\n')).toMatch(
      /untranslatedShare|termConsistency/,
    )
  })

  it('catches a merged narration+dialogue line that drops a paragraph slot (4a)', () => {
    const baseline = readBaseline()
    const glossary = readGlossary()
    const en = [
      '# Chapter 4a — The Square',
      '',
      'Aelwyn crossed the square of Everspring while the bells rang over the rooftops.',
      '',
      '"We leave at dawn," she said. "The Shadowveil cannot wait any longer."',
    ].join('\n')
    const merged = JSON.stringify({
      title: 'Глава 4a — Площадь',
      paragraphs: [
        'Аэлвин пересекла площадь Эверспринга, пока колокола звонили над крышами. «Мы выходим на рассвете», — сказала она. «Теневейл не может больше ждать».',
      ],
    })
    const violations = compareToBaseline(
      scoreRecording(en, merged, glossary).metrics,
      baseline.tolerances,
    )
    const names = violations.map((violation) => violation.metric)

    expect(names).toContain('parseFailureRate')
    expect(names).toContain('lengthRatioLines')
    expect(names).toContain('parityErrors')
  })

  it('catches a slot-preserving merged line only via term consistency (4b)', () => {
    const baseline = readBaseline()
    const glossary = readGlossary()
    const en = [
      '# Chapter 4b — The Square',
      '',
      'Aelwyn crossed the square of Everspring while the bells rang over the rooftops and the morning crowd parted before her without a word, and the market stalls were still shuttered against the morning cold.',
      '',
      '"We leave at dawn," she said, once the guards had closed the gate behind them and the square had emptied. "The Shadowveil cannot wait any longer, and neither can we."',
    ].join('\n')
    // The dialogue is fused into the narration paragraph and re-wrapped so both slots stay
    // occupied; the merge drops the character name, leaving the source term untranslated.
    // Every structural metric still passes — only the glossary term check notices.
    const merged = JSON.stringify({
      title: 'Глава 4b — Площадь',
      paragraphs: [
        'Она пересекла площадь Эверспринга, пока колокола звонили над крышами, а утренняя толпа расступалась перед ней без слова. Старик у колодца поднял на неё глаза, но приветствовать не решился: за последнюю неделю в город пришло слишком много тревожных вестей.',
        '«Мы выходим на рассвете», — сказала она, когда стража закрыла за ними ворота и площадь опустела. «Теневейл не может больше ждать, и мы тоже». Aelwyn посмотрела на темнеющие холмы.',
      ],
    })
    const scored = scoreRecording(en, merged, glossary)
    const violations = compareToBaseline(scored.metrics, baseline.tolerances)

    expect(violations.map((violation) => violation.metric)).toEqual([
      'termConsistency',
      'termConsistencyIssues',
    ])
    expect(scored.findings.some((finding) => finding.code === 'term-consistency')).toBe(true)

    const withoutTerms = compareToBaseline(scoreRecording(en, merged).metrics, baseline.tolerances)
    expect(withoutTerms).toEqual([])
  })

  it('keeps the production fixtures at book shape', () => {
    for (const chapter of productionChapters) {
      const label = `chapter${chapter}`
      const testCase = loadCase(label)
      const lines = paragraphLines(testCase.en)
      expect(lines.length, `${label} body lines`).toBeGreaterThanOrEqual(10)
      expect(lines.length, `${label} body lines`).toBeLessThanOrEqual(17)
      const longest = Math.max(...lines.map((line) => line.length))
      expect(longest, `${label} longest line`).toBeGreaterThanOrEqual(400)
      // The recording has to stay slot-for-slot with the source or it stops being a pass case.
      expect(parseRecording(testCase.raw).paragraphs, `${label} slots`).toHaveLength(lines.length)
    }
  })

  it('catches a merged line that drops a slot from a 16-line chapter', () => {
    const testCase = loadCase('chapter4')
    const merged = mergeSlots(parseRecording(testCase.raw), 1)
    const scored = scoreRecording(testCase.en, JSON.stringify(merged), readGlossary())

    expect(violatingMetrics(scored)).toEqual([
      'parityErrors',
      'lengthRatioLines',
      'parseFailureRate',
    ])
    // One merge costs a 4-slot fixture 25% of its slots and this one 6%, and it moves
    // lengthRatioLines by 0.22 there against 0.06 here. The ratio floor of 0.95 stops seeing a
    // single merge from 20 body lines on, so parityErrors and parseFailureRate are what hold the
    // gate at book length — measurable only because a book-length fixture exists.
    expect(scored.metrics.parseFailureRate).toBeLessThan(0.1)
    expect(scored.metrics.lengthRatioLines).toBeGreaterThan(0.93)

    const short = scoreRecording(
      loadCase('chapter1').en,
      JSON.stringify(mergeSlots(parseRecording(loadCase('chapter1').raw), 0)),
      readGlossary(),
    )
    expect(short.metrics.parseFailureRate).toBeGreaterThan(scored.metrics.parseFailureRate ?? 0)
  })

  it('catches a 400+ char line re-wrapped into two output lines', () => {
    const testCase = loadCase('chapter4')
    const recording = parseRecording(testCase.raw)
    const longSlot = recording.paragraphs[1] ?? ''
    expect(longSlot.length, 'the fixture line under test').toBeGreaterThanOrEqual(400)

    const rewrapped = rewrapSlot(recording, 1)
    const scored = scoreRecording(testCase.en, JSON.stringify(rewrapped), readGlossary())
    const names = violatingMetrics(scored)

    // Slot count and every ratio survive the re-wrap; only the line structure reports it.
    expect(names).toEqual(['parityErrors'])
    expect(scored.metrics.parseFailureRate).toBe(0)
    expect(scored.metrics.lengthRatioLines).toBeGreaterThan(1)
    expect(scored.findings.some((finding) => finding.code === 'line-count')).toBe(true)
  })

  it('leaves a slot-preserving merge invisible to the structural metrics', () => {
    const testCase = loadCase('chapter4')
    const merged = slotPreservingMerge(parseRecording(testCase.raw))
    const scored = scoreRecording(testCase.en, JSON.stringify(merged), readGlossary())

    expect(merged.paragraphs).toHaveLength(parseRecording(testCase.raw).paragraphs.length)
    expect(scored.metrics.parseFailureRate).toBe(0)
    expect(scored.metrics.lengthRatioLines).toBe(1)
    expect(violatingMetrics(scored).filter((metric) => !metric.startsWith('term'))).toEqual([])
  })

  it('catches a production-size merged line only through the glossary term check', () => {
    const testCase = loadCase('chapter4')
    const merged = leakSourceName(slotPreservingMerge(parseRecording(testCase.raw)), 5, 'Aelwyn')
    const scored = scoreRecording(testCase.en, JSON.stringify(merged), readGlossary())

    expect(violatingMetrics(scored)).toEqual(['termConsistency', 'termConsistencyIssues'])
    expect(scored.findings.some((finding) => finding.code === 'term-consistency')).toBe(true)

    // Same recording, no glossary: the gate passes a merged narration line at book length.
    expect(
      compareToBaseline(
        scoreRecording(testCase.en, JSON.stringify(merged)).metrics,
        readBaseline().tolerances,
      ),
    ).toEqual([])
  })

  it('reports malformed recordings as a full parse failure', () => {
    const testCase = loadCases()[0]
    expect(testCase).toBeDefined()
    if (!testCase) return

    const broken = scoreRecording(testCase.en, '{"title":', readGlossary())
    expect(broken.metrics.parseFailureRate).toBe(1)
    expect(broken.findings.some((finding) => finding.code === 'recording-parse')).toBe(true)
  })
})
