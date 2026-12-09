export type FileViewKind = 'markdown' | 'json' | 'jsonl' | 'yaml' | 'log' | 'code' | 'text'

export type JsonParseResult = { ok: true; value: unknown } | { ok: false; error: string }

export interface JsonTableData {
  path: string
  rows: Array<Record<string, unknown>>
  columns: string[]
}

export interface ChapterCounterpart {
  path: string
  label: string
}

type ChapterDirectory = 'en' | 'ru' | 'normalized' | 'prepared'

interface ChapterPath {
  prefix: string
  directory: ChapterDirectory
  file: string
}

const CODE_EXTENSIONS = new Set([
  'ts',
  'mts',
  'cts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'vue',
  'svelte',
  'py',
  'rs',
  'go',
  'java',
  'kt',
  'kts',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'sh',
  'bash',
  'zsh',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'sass',
  'less',
  'xml',
  'toml',
  'ini',
  'cfg',
  'conf',
])

const PREFERRED_TABLE_KEYS = [
  'terms',
  'entities',
  'chapters',
  'toc',
  'rows',
  'items',
  'warnings',
  'people',
  'lines',
  'pairs',
  'runs',
  'records',
] as const

const COUNTERPART_ORDER: Readonly<Record<ChapterDirectory, readonly ChapterDirectory[]>> = {
  en: ['ru'],
  ru: ['en', 'normalized', 'prepared'],
  normalized: ['ru', 'en', 'prepared'],
  prepared: ['ru', 'en', 'normalized'],
}

const CHAPTER_PATH = /^(?:(.+)\/)?chapters\/(en|ru|normalized|prepared)\/(chapter[^/.]+\.md)$/i

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
}

export function fileViewKind(path: string): FileViewKind {
  const extension = extensionOf(path)
  if (extension === 'md' || extension === 'markdown') return 'markdown'
  if (extension === 'json') return 'json'
  if (extension === 'jsonl' || extension === 'ndjson') return 'jsonl'
  if (extension === 'yaml' || extension === 'yml') return 'yaml'
  if (extension === 'log') return 'log'
  if (CODE_EXTENSIONS.has(extension)) return 'code'
  return 'text'
}

export function splitFrontmatter(text: string): { header: string | null; body: string } {
  const match = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/.exec(text)
  if (!match) return { header: null, body: text }
  return { header: match[1] ?? '', body: text.slice(match[0].length) }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function parseJsonText(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (cause) {
    return { ok: false, error: errorMessage(cause) }
  }
}

export function parseJsonlText(text: string): JsonParseResult {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const values: unknown[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? ''
    if (line === '') continue
    try {
      values.push(JSON.parse(line) as unknown)
    } catch (cause) {
      return { ok: false, error: `Line ${index + 1}: ${errorMessage(cause)}` }
    }
  }
  return { ok: true, value: values }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function tableFromArray(entries: readonly unknown[], path: string): JsonTableData | null {
  const rows: Array<Record<string, unknown>> = []
  for (const entry of entries) {
    if (!isPlainObject(entry)) return null
    rows.push(entry)
  }
  const columns: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    for (const column of Object.keys(row)) {
      if (seen.has(column)) continue
      seen.add(column)
      columns.push(column)
    }
  }
  return { path, rows, columns }
}

function tableFromObjectMap(value: Record<string, unknown>, path: string): JsonTableData | null {
  const rows: Array<Record<string, unknown>> = []
  for (const [key, entry] of Object.entries(value)) {
    if (key.startsWith('_') || !isPlainObject(entry)) continue
    rows.push({ key, ...entry })
  }
  if (rows.length === 0) return null
  return tableFromArray(rows, path)
}

export function jsonTableData(value: unknown): JsonTableData | null {
  if (Array.isArray(value)) return tableFromArray(value, '')
  if (!isPlainObject(value)) return null

  for (const key of PREFERRED_TABLE_KEYS) {
    const candidate = value[key]
    if (Array.isArray(candidate)) {
      const table = tableFromArray(candidate, key)
      if (table) return table
    }
    if (isPlainObject(candidate)) {
      const table = tableFromObjectMap(candidate, key)
      if (table) return table
    }
  }

  for (const [key, candidate] of Object.entries(value)) {
    if (!Array.isArray(candidate)) continue
    const table = tableFromArray(candidate, key)
    if (table) return table
  }

  return tableFromObjectMap(value, '')
}

function chapterPath(path: string): ChapterPath | null {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\/+/, '')
  const match = CHAPTER_PATH.exec(normalized)
  if (!match) return null
  const directory = match[2]?.toLowerCase()
  if (
    directory !== 'en' &&
    directory !== 'ru' &&
    directory !== 'normalized' &&
    directory !== 'prepared'
  ) {
    return null
  }
  const file = match[3]
  if (!file) return null
  return { prefix: match[1] ?? '', directory, file }
}

export function isChapterMarkdown(path: string): boolean {
  return chapterPath(path) !== null
}

function directoryLabel(directory: ChapterDirectory): string {
  return directory === 'ru' ? 'RU' : 'EN'
}

export function chapterCounterparts(path: string): ChapterCounterpart[] {
  const chapter = chapterPath(path)
  if (!chapter) return []
  return COUNTERPART_ORDER[chapter.directory].map((directory) => ({
    path: `${chapter.prefix === '' ? '' : `${chapter.prefix}/`}chapters/${directory}/${chapter.file}`,
    label: directoryLabel(directory),
  }))
}

/** `RU` for the Russian tree, `EN` for every other chapter directory. */
export function chapterSideLabel(path: string): string {
  const chapter = chapterPath(path)
  return chapter ? directoryLabel(chapter.directory) : 'EN'
}

/**
 * First counterpart that `exists` accepts, in preference order. The loader returns nothing: only
 * its rejection matters, so the caller can open the path without loading the text twice.
 */
export async function resolveChapterCounterpart(
  path: string,
  exists: (candidate: string) => Promise<unknown>,
): Promise<ChapterCounterpart | null> {
  for (const candidate of chapterCounterparts(path)) {
    try {
      await exists(candidate.path)
      return candidate
    } catch {}
  }
  return null
}
