import { defineBuiltinFilter, numberParam, stringItem } from './builtin.js'

/** A repeated run must use at most this many distinct characters (case-insensitive). */
const MAX_ALPHABET = 3

/** The dominant character must make up at least this share of the line. */
const DOMINANT_RATIO = 0.5

/** Symbol-only runs (`-----`, `.....`, `*******`) are junk from this length on; `...` stays. */
const MIN_SYMBOL_RUN = 4

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

function frequencyOf(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)
  return counts
}

/**
 * True for character spam: no whitespace, at most {@link MAX_ALPHABET} distinct characters
 * (case-insensitive) and one dominant character filling at least {@link DOMINANT_RATIO} of
 * the line. Word-like runs must reach `min` characters; symbol-only runs use
 * {@link MIN_SYMBOL_RUN}, so a divider like `-------` drops while an ellipsis stays. Covers
 * `AAAAAAAA`, `AHAHAHAH`, `Awoooooo`, `_______`, `.....` and `*******` while real words stay.
 */
function isRepetition(line: string, min: number): boolean {
  const threshold = HAS_LETTER_OR_DIGIT.test(line) ? min : Math.min(min, MIN_SYMBOL_RUN)
  if (line.length < threshold || /\s/u.test(line)) return false
  const counts = frequencyOf(line.toLowerCase())
  if (counts.size > MAX_ALPHABET) return false
  const dominant = Math.max(...counts.values())
  return dominant / line.length >= DOMINANT_RATIO
}

/**
 * `filter://no-repetition?min=<n>` — drops character-spam lines such as `AAAAAAAA`,
 * `AHAHAHAH`, `Awoooooo` or `------`, where a tiny alphabet is repeated with nothing else on
 * the line. `min` is the minimum line length to consider (default 8). Non-string items drop.
 */
export const noRepetition = defineBuiltinFilter({
  id: 'FT013',
  name: 'no-repetition',
  description:
    'Drops character-spam lines (tiny alphabet repeated, e.g. AAAAAAAA, AHAHAHAH, -------); min length defaults to 8; drops non-string items',
  appliesTo: 'string',
  params: [{ name: 'min', in: 'query', type: 'number', default: 8, min: 1 }],
  when: (ex, params) => {
    const value = stringItem(ex)
    if (value === undefined) return false
    return !isRepetition(value.trim(), numberParam(params, 'min'))
  },
})
