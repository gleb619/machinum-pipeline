import { defineBuiltinFilter, stringItem } from './builtin.js'

/** Mojibake markers: the Latin-1 window a UTF-8 byte or two leaks into. */
const MOJIBAKE_MARKERS = /[ÂÃâ]/gu

/**
 * A full mojibake pair — a marker followed by the Latin-1 punctuation a UTF-8 continuation
 * byte decodes to (`â€™`, `Ã©`, `Â€`). One pair is a strong signal, the ratio catches walls.
 */
const MOJIBAKE_SEQUENCE =
  /[ÂÃâ][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122\u2126]+/gu

/** Stacked combining marks are the Zalgo signature. */
const COMBINING_MARK = /\p{M}/gu

/** Letters and digits are what real prose is made of. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu

/** Share of the compact line that mojibake sequences must cover before it is dropped. */
const MOJIBAKE_RATIO = 0.25

/** Share of combining marks that counts as Zalgo rather than a stray accent. */
const COMBINING_RATIO = 0.25

/** Share of replacement characters that means the encoding is broken. */
const REPLACEMENT_RATIO = 0.02

/** Walls of emoji/punctuation shorter than this are separators, not junk. */
const MIN_WALL_LENGTH = 4

function countOf(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

/** Total characters covered by mojibake sequences (`â€™`, `Ã©`, …). */
function mojibakeChars(text: string): number {
  let total = 0
  for (const match of text.matchAll(MOJIBAKE_SEQUENCE)) total += match[0].length
  return total
}

/**
 * True when the line carries no words at all (emoji/punctuation wall) or is dominated by
 * encoding damage: mojibake sequences, U+FFFD replacement characters or stacked combining marks.
 */
function isGarbled(line: string): boolean {
  const compact = line.replace(/\s+/gu, '')
  if (compact.length === 0) return false
  const size = compact.length
  if (countOf(compact, COMBINING_MARK) / size >= COMBINING_RATIO) return true
  if (countOf(compact, /\uFFFD/gu) / size >= REPLACEMENT_RATIO) return true
  if (mojibakeChars(compact) / size >= MOJIBAKE_RATIO) return true
  if (countOf(compact, MOJIBAKE_MARKERS) / size >= MOJIBAKE_RATIO) return true
  return countOf(compact, LETTER_OR_DIGIT) === 0 && size >= MIN_WALL_LENGTH
}

/**
 * `filter://no-typo-symbols` — drops lines that are mostly wrong symbols or broken encoding:
 * mojibake (`Ã¢Â€Â™`-style), U+FFFD replacement characters, Zalgo (stacked combining marks) and
 * pure emoji/punctuation walls. Prose with a stray accent or dash stays. Non-string items drop.
 */
export const noTypoSymbols = defineBuiltinFilter({
  id: 'FT014',
  name: 'no-typo-symbols',
  description:
    'Drops lines made of mojibake, replacement characters, Zalgo marks or emoji/punctuation walls; drops non-string items',
  appliesTo: 'string',
  when: (ex) => {
    const value = stringItem(ex)
    return value !== undefined && !isGarbled(value.trim())
  },
})
