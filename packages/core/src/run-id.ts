import { randomBytes, randomInt } from 'node:crypto'
import { SUFFIX_ALPHABET } from './constants.js'

/**
 * Human-friendly run identity.
 *
 * `<crc32(sourceText)>-<YYYYMMDD>-<color>-<4 alnum>`
 *
 * The first segment is the run *family*: every run started from the same pipeline source
 * text shares it, so the UI can group replays/reruns of one pipeline. The rest keeps runs
 * of the same family distinct and sortable, while staying filesystem-safe (lowercase ASCII,
 * no separators beyond `-`) because a run id is also a directory name under `.mt/runs`.
 */

/** Palette used for the third run-id segment. Keep it short, lowercase and path-safe. */
export const RUN_ID_COLORS = [
  'red',
  'blue',
  'green',
  'amber',
  'violet',
  'teal',
  'rose',
  'lime',
] as const

export type RunIdColor = (typeof RUN_ID_COLORS)[number]

/** RFC 1952 CRC-32 table (polynomial 0xedb88320). */
// constants-allow: value derived from runtime/module state
const CRC32_TABLE: readonly number[] = (() => {
  const table: number[] = []
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table.push(value >>> 0)
  }
  return table
})()

/** CRC-32 of a UTF-8 string as 8 lowercase hex digits. `crc32Hex('123456789') === 'cbf43926'`. */
export function crc32Hex(input: string): string {
  let crc = 0xffffffff
  for (const byte of Buffer.from(input, 'utf8')) {
    const entry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0
    crc = (crc >>> 8) ^ entry
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

/** Family id of a pipeline source: runs from the same source text share it. */
export function familyFromSource(sourceText: string): string {
  return crc32Hex(sourceText)
}

/** `YYYYMMDD` in UTC. */
function dateStamp(now: Date): string {
  const year = now.getUTCFullYear().toString().padStart(4, '0')
  const month = (now.getUTCMonth() + 1).toString().padStart(2, '0')
  const day = now.getUTCDate().toString().padStart(2, '0')
  return `${year}${month}${day}`
}

/** Four random lowercase alphanumerics. */
function randomSuffix(): string {
  let suffix = ''
  for (const byte of randomBytes(4)) {
    suffix += SUFFIX_ALPHABET[byte % SUFFIX_ALPHABET.length] ?? 'a'
  }
  return suffix
}

/**
 * Mint a run id for a pipeline source. `now` is injectable for tests; production callers omit it.
 * Uniqueness comes from the random color + suffix, so two runs in the same second never collide
 * (and the run-lock still guards the pathological case).
 */
export function createRunId(sourceText: string, now: Date = new Date()): string {
  const family = familyFromSource(sourceText)
  const color = RUN_ID_COLORS[randomInt(0, RUN_ID_COLORS.length)] ?? 'red'
  return `${family}-${dateStamp(now)}-${color}-${randomSuffix()}`
}
