import { defineBuiltinFilter, stringItem } from './builtin.js'

/** Site-reader boilerplate phrases, matched case-insensitively against a whole short line. */
const BOILERPLATE_PATTERNS: readonly RegExp[] = [
  /^\s*[-[(（*_~–—]?\s*(?:the\s+)?(?:chapter|chapter's)\s+(?:end|ends|complete[d]?|finished)\s*[\])）*_~-]?\s*$/iu,
  /\b(?:the\s+)?end\s+of\s+(?:the\s+)?chapter\b/iu,
  /\b(?:this\s+)?chapter\s+(?:was|is)\s+(?:translated|brought\s+to\s+you)\b/iu,
  /\breport\s+(?:a\s+|any\s+)?(?:mistakes?|typos?|errors?|issues?)\b/iu,
  /\b(?:found|spot(?:ted)?)\s+(?:a\s+|any\s+)?(?:mistakes?|typos?|errors?)\b/iu,
  /\bplease\s+(?:report|notify|tell\s+us)\b/iu,
  /\b(?:translated|edited|proofread|proofreaded)\s+by\b/iu,
  /\btranslation\s+(?:group|team)\b/iu,
  /\bread\s+(?:the\s+)?latest\s+chapters?\s+at\b/iu,
  /\ball\s+rights\s+reserved\b|©/iu,
]

/** Navigation bars are short by construction; the guard keeps prose out. */
const NAV_PATTERNS: readonly RegExp[] = [
  /\b(?:previous|prev|back)\b[^.!?]{0,40}\bnext\b/iu,
  /^\s*(?:←|«|<|\[)?\s*(?:prev|previous|back)\s*(?:chapter|page)?\s*(?:→|»|>|\||$)/iu,
  /^\s*(?:next|next\s+chapter)\s*(?:→|»|>)\s*$/iu,
  /\b(?:table\s+of\s+contents|toc)\s*(?:[|·•→»>-]|\bnext\b|\bprev)/iu,
  /^\s*(?:table\s+of\s+contents|contents|toc)\s*:?\s*$/iu,
]

const MAX_NAV_LENGTH = 120

function navigationLine(line: string): boolean {
  return line.length <= MAX_NAV_LENGTH && NAV_PATTERNS.some((pattern) => pattern.test(line))
}

/**
 * `filter://no-boilerplate` — drops site-reader boilerplate: "chapter end", "report mistakes",
 * translation credits and "Previous | TOC | Next" navigation lines. Non-string items drop.
 */
export const noBoilerplate = defineBuiltinFilter({
  id: 'FT012',
  name: 'no-boilerplate',
  description:
    'Drops site-reader boilerplate ("chapter end", "report mistakes", previous/TOC/next nav); drops non-string items',
  appliesTo: 'string',
  when: (ex) => {
    const value = stringItem(ex)
    if (value === undefined) return false
    const line = value.trim()
    if (line.length === 0) return true
    if (BOILERPLATE_PATTERNS.some((pattern) => pattern.test(line))) return false
    return !navigationLine(line)
  },
})
