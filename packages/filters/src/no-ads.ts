import { defineBuiltinFilter, stringItem } from './builtin.js'

/**
 * Known ad, patronage and banner phrases, matched case-insensitively against the whole line.
 *
 * The list is deliberately concrete (platform names, campaign catchphrases) so ordinary prose
 * that merely mentions support or a patron is not caught; the short-line guard below covers
 * the remaining ambiguity.
 */
const AD_PATTERNS: readonly RegExp[] = [
  /\b(?:patreon|ko-?fi|buymeacoffee)\.com\b/iu,
  /\b(?:paypal\.me|venmo\.com|cash\.app)\//iu,
  /\bbuy\s+me\s+a\s+coffee\b/iu,
  /\badvanced\s+(?:chapters?|episodes?|content)\b/iu,
  /\b(?:support|sponsor)\s+(?:us|me|the\s+(?:author|translator|team))\b/iu,
  /\b(?:support|sponsor)\b[^.!?]{0,50}\b(?:patreon|ko-?fi|paypal|buymeacoffee|discord)\b/iu,
  /\b(?:visit|check\s+out)\s+(?:our|my)\s+(?:site|website|web\s?site|discord|server|patreon)\b/iu,
  /\bjoin\s+(?:our|my|the)\s+(?:discord|telegram|patreon|server)\b/iu,
  /\b(?:read|continue)\s+(?:ahead|more|reading)\s+(?:at|on)\s+(?:patreon|ko-?fi|discord|telegram|(?:our|my|the)\s+(?:site|website|patreon))\b/iu,
  /\bread\s+the\s+latest\s+chapters?\b/iu,
  /\bearly\s+access\b/iu,
  /\bexclusive\s+(?:chapters?|access)\b/iu,
  /^\s*(?:sponsored\s+by\b|advertisement\b|ad\s*[:|—-])/iu,
  /\bpromo(?:tion)?\s+break\b/iu,
  /\bthank\s+you\s+(?:to\s+)?(?:my|our)\s+patrons?\b/iu,
  /\bget\s+(?:it|the\s+chapters?)\s+on\s+(?:amazon|patreon|paypal)\b/iu,
]

/** Banner lines are short; long paragraphs mentioning a platform stay untouched. */
const MAX_BANNER_LENGTH = 200

/**
 * `filter://no-ads` — drops known ad/patronage/banner lines ("support us on Patreon",
 * "advanced chapters at …", ko-fi links, "visit our site", …). Case-insensitive,
 * length-guarded pattern list maintained in this module. Non-string items drop.
 */
export const noAds = defineBuiltinFilter({
  id: 'FT011',
  name: 'no-ads',
  description:
    'Drops ad/patronage banner lines (patreon, ko-fi, "advanced chapters at", "visit our site"); drops non-string items',
  appliesTo: 'string',
  when: (ex) => {
    const value = stringItem(ex)
    if (value === undefined) return false
    const line = value.trim()
    if (line.length === 0 || line.length > MAX_BANNER_LENGTH) return true
    return !AD_PATTERNS.some((pattern) => pattern.test(line))
  },
})
