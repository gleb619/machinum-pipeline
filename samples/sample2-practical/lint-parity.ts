/**
 * Standalone EN/RU line-parity check (no `mt` run needed).
 *
 *   tsx lint-parity.ts [enDir] [ruDir]
 *
 * Chapters are paired by number, so the EN side may be the fixated chapters
 * (`chapters/prepared`), the canonical book (`chapters/normalized`) or the source book
 * itself (`books/book2`, whose files are named `chapter-<N>.en.md`). Files without a chapter
 * number (`index.md`, `plot.md`) are not chapters and never enter the corpus.
 *
 * Without arguments the EN side is the fixated chapters of the last run, else the book; the RU
 * side is `chapters/ru`. `MT_ONLY_CHAPTERS` narrows the corpus to the selected chapters.
 *
 * Prints one table row per chapter and exits 1 when any chapter has a hard error or its
 * counterpart is missing; exits 2 when a directory cannot be read.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chapterSelection } from '@mt/core'
import { lintLineParity } from '@mt/tools'
import { chapterFiles, sourceText, targetText } from './lib/parity.js'

const SAMPLE_DIR = resolve(import.meta.dirname)
const FIXATED_EN = resolve(SAMPLE_DIR, 'chapters/prepared')
const BOOK_EN = resolve(SAMPLE_DIR, '../../books/book2')
const RU_CHAPTERS = resolve(SAMPLE_DIR, 'chapters/ru')

/** The chapter files of a directory; exits 2 when the directory holds no chapter. */
async function readChapters(dir: string): Promise<Map<number, string>> {
  let files: Map<number, string>
  try {
    files = await chapterFiles(dir)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error(`lint-parity: cannot read '${dir}': ${reason}`)
    process.exit(2)
  }
  if (files.size === 0) {
    console.error(`lint-parity: no chapters in '${dir}'`)
    process.exit(2)
  }
  return files
}

/** The EN side of the comparison: the fixated chapters of the last run, else the book itself. */
async function defaultEnDir(): Promise<string> {
  try {
    if ((await chapterFiles(FIXATED_EN)).size > 0) return FIXATED_EN
  } catch {
    // no fixated chapters yet
  }
  return BOOK_EN
}

const [enArg, ruArg] = process.argv.slice(2)
const enDir = enArg !== undefined ? resolve(enArg) : await defaultEnDir()
const ruDir = ruArg !== undefined ? resolve(ruArg) : RU_CHAPTERS

const enFiles = await readChapters(enDir)
const ruFiles = await readChapters(ruDir)
const selection = chapterSelection(process.env)
const numbers = [...new Set([...enFiles.keys(), ...ruFiles.keys()])]
  .filter((number) => !selection || selection.has(number))
  .sort((a, b) => a - b)

const rows: string[][] = [
  ['chapter', 'EN lines', 'RU lines', 'cyr', 'errors', 'warn', 'first issue'],
]
let failed = false
for (const number of numbers) {
  const enPath = enFiles.get(number)
  const ruPath = ruFiles.get(number)
  if (enPath === undefined || ruPath === undefined) {
    failed = true
    const present = enPath ?? ruPath
    const lines =
      present === undefined ? '-' : String((await readFile(present, 'utf-8')).split('\n').length)
    rows.push([
      String(number),
      enPath === undefined ? '-' : lines,
      ruPath === undefined ? '-' : lines,
      '-',
      '-',
      '-',
      enPath === undefined ? 'EN chapter missing' : 'RU chapter missing',
    ])
    continue
  }
  const en = sourceText(await readFile(enPath, 'utf-8'))
  const ru = targetText(await readFile(ruPath, 'utf-8'))
  const report = lintLineParity(en, ru)
  if (!report.ok) failed = true
  const first = report.issues.find((issue) => issue.severity === 'error') ?? report.issues[0]
  rows.push([
    String(number),
    String(report.enLines),
    String(report.ruLines),
    report.cyrillicRatio.toFixed(2),
    String(report.errors),
    String(report.warnings),
    first ? `${first.code}${first.line ? `@${first.line}` : ''}` : '',
  ])
}

console.log(`EN  ${enDir}`)
console.log(`RU  ${ruDir}`)
const widths = (rows[0] as string[]).map((_, c) =>
  Math.max(...rows.map((row) => (row[c] ?? '').length)),
)
for (const row of rows)
  console.log(
    row
      .map((cell, c) => cell.padEnd(widths[c] ?? 0))
      .join('  ')
      .trimEnd(),
  )
console.log(failed ? 'FAIL: parity errors' : `OK: ${numbers.length} chapter(s)`)
process.exit(failed ? 1 : 0)
