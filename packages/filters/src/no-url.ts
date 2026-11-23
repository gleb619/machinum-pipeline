import { defineBuiltinFilter, stringItem } from './builtin.js'

/**
 * A URL, a Markdown link/image or an HTML `<a>`/`<img>` tag. Alternation order matters:
 * a Markdown construct wins over the bare URL inside it, so matched lengths never overlap
 * when the line is measured.
 */
const LINK_PATTERN =
  /!?\[[^\]]*\]\([^)\s]*\)|<(?:img|a)\b[^>]*>|\b(?:https?:\/\/|www\.)[^\s<>"']+/giu

/** Discord and Telegram invites are dropped wherever they appear. */
const INVITE_PATTERN = /\b(?:discord\.gg|discord(?:app)?\.com\/invite|(?:t|telegram)\.me)\/\S*/iu

/** A bracketed image placeholder: `[image]`, `(Image: cover)`, `[illustration — map]`. */
const IMAGE_ONLY_PATTERN =
  /^\s*[[(（]\s*(?:image|img|illustration|picture|photo|cover)\b[^)\]}）]*[\])}）]\s*$/iu

/** Share of non-space characters that must belong to a link for the line to count as URL-heavy. */
const MOSTLY_URL_RATIO = 0.5

/** Total length of every link construct found in `line` (non-overlapping matches). */
function linkChars(line: string): number {
  let total = 0
  for (const match of line.matchAll(LINK_PATTERN)) total += match[0].length
  return total
}

/** True when `line` is an invite, an image placeholder, or mostly made of links. */
function urlLine(line: string): boolean {
  if (INVITE_PATTERN.test(line)) return true
  if (IMAGE_ONLY_PATTERN.test(line)) return true
  const nonSpace = line.replace(/\s+/gu, '')
  if (nonSpace.length === 0) return false
  return linkChars(line) / nonSpace.length >= MOSTLY_URL_RATIO
}

/**
 * `filter://no-url` — drops URL lines: bare `https://…`/`www.…` links, Markdown/HTML image
 * and link constructs, Discord/Telegram invites, and lines whose non-space content is mostly
 * a link (link-to-text ratio ≥ 0.5). Non-string items drop.
 */
export const noUrl = defineBuiltinFilter({
  id: 'FT010',
  name: 'no-url',
  description:
    'Drops URL lines (bare links, image links, invites, link-heavy lines); drops non-string items',
  appliesTo: 'string',
  when: (ex) => {
    const value = stringItem(ex)
    return value !== undefined && !urlLine(value)
  },
})
