import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { lintLineParity } from '@mt/tools'
import type { BackupMeta } from '../backup-run.js'
import type { TimingsRecord } from '../run-book.js'
import { analyzeNames } from './names.js'
import { count, readJson, readText, words } from './text-metrics.js'
import type { ChapterQuality, RunData, RunDefects } from './types.js'

const CYRILLIC = /[Ѐ-ӿ]/g
const LETTER = /\p{L}/gu
const METADATA = /<(terms|result|id|translated)\b/gi

async function chapterNumbers(dir: string): Promise<number[]> {
  try {
    const names = await readdir(join(dir, 'chapters/normalized'))
    const numbers = names
      .map((name) => /^chapter(\d+)\.md$/.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]))
    return [...new Set(numbers)].sort((x, y) => x - y)
  } catch {
    return []
  }
}

async function countMarkdown(dir: string): Promise<number> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.md')).length
  } catch {
    return 0
  }
}

async function readChapter(dir: string, chapter: number): Promise<ChapterQuality | undefined> {
  const en = await readText(join(dir, 'chapters/normalized', `chapter${chapter}.md`))
  const ru = await readText(join(dir, 'chapters/ru', `chapter${chapter}.md`))
  if (en === undefined || ru === undefined) return undefined

  const report = lintLineParity(en, ru)
  const first = report.issues.find((issue) => issue.severity === 'error') ?? report.issues[0]
  const letters = count(LETTER, ru)
  const foreignScript = report.issues.filter((issue) => issue.code === 'foreign-script').length
  const metadataLeaks = count(METADATA, ru)
  const enWords = words(en)
  const lenRatio = enWords === 0 ? 0 : words(ru) / enWords

  return {
    chapter,
    enLines: report.enLines,
    ruLines: report.ruLines,
    parityErrors: report.errors,
    warnings: report.warnings,
    ...(first ? { firstIssue: `${first.code}${first.line ? `@${first.line}` : ''}` } : {}),
    cyrShare: letters === 0 ? 0 : count(CYRILLIC, ru) / letters,
    lenRatio,
    foreignScript,
    metadataLeaks,
    ok: report.ok && foreignScript === 0 && metadataLeaks === 0,
  }
}

export async function loadRun(dir: string): Promise<RunData> {
  const meta = await readJson<BackupMeta>(join(dir, 'meta.json'))
  const timings = await readJson<TimingsRecord>(join(dir, 'timings.json'))
  const numbers = await chapterNumbers(dir)
  const chapters: ChapterQuality[] = []
  for (const chapter of numbers) {
    const quality = await readChapter(dir, chapter)
    if (quality) chapters.push(quality)
  }
  const names = await analyzeNames(dir)
  return {
    dir,
    label: meta?.label ?? basename(dir),
    ...(meta ? { meta } : {}),
    ...(timings ? { timings } : {}),
    chapters,
    enFiles: meta?.counts.normalized ?? (await countMarkdown(join(dir, 'chapters/normalized'))),
    ruFiles: await countMarkdown(join(dir, 'chapters/ru')),
    ...(names ? { names } : {}),
  }
}

export function summarize(run: RunData): RunDefects {
  const parityErrors = run.chapters.reduce((sum, chapter) => sum + chapter.parityErrors, 0)
  const foreignScript = run.chapters.reduce((sum, chapter) => sum + chapter.foreignScript, 0)
  const metadataLeaks = run.chapters.reduce((sum, chapter) => sum + chapter.metadataLeaks, 0)
  return {
    chapters: run.chapters.length,
    okChapters: run.chapters.filter((chapter) => chapter.ok).length,
    parityErrors,
    foreignScript,
    metadataLeaks,
    hard: parityErrors + foreignScript + metadataLeaks,
  }
}
