import type { BackupMeta } from '../backup-run.js'
import type { TimingsRecord } from '../run-book.js'

export interface ChapterQuality {
  chapter: number
  enLines: number
  ruLines: number
  parityErrors: number
  warnings: number
  firstIssue?: string
  cyrShare: number
  lenRatio: number
  foreignScript: number
  metadataLeaks: number
  ok: boolean
}

export interface RunDefects {
  chapters: number
  okChapters: number
  parityErrors: number
  foreignScript: number
  metadataLeaks: number
  hard: number
}

export interface NameEntryStats {
  name: string
  /** Occurrences of the exact pinned form or its genitive. */
  table: number
  /** Occurrences of drifting tokens attributed to this name. */
  variants: number
}

export interface NameVariantRow {
  name: string
  variant: string
  count: number
}

export interface NameStats {
  entries: NameEntryStats[]
  seen: number
  tableHits: number
  variantHits: number
  topVariants: NameVariantRow[]
}

export interface CompareOptions {
  /** Run directory A (e.g. `runs/baseline`). */
  a: string
  /** Run directory B. */
  b: string
}

export interface CompareResult {
  markdown: string
  defects: { a: RunDefects; b: RunDefects; total: number }
}

export interface RunData {
  dir: string
  label: string
  meta?: BackupMeta
  timings?: TimingsRecord
  chapters: ChapterQuality[]
  enFiles: number
  ruFiles: number
  names?: NameStats
}

export interface NameTableEntry {
  name: string
  ru: string
  gen: string
}

export interface NameForm {
  name: string
  token: string
  words: number
}

export interface CliArgs {
  a: string
  b: string
  out?: string
}
