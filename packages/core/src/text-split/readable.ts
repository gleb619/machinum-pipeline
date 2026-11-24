import { splitSentenceUnits } from './units.js'

interface ReadableUnit {
  text: string
  paragraph: number
}

function joinReadableUnits(units: readonly ReadableUnit[], forcedSeparator?: string): string {
  let output = ''
  let previousParagraph: number | undefined
  for (const unit of units) {
    if (output.length === 0) {
      output = unit.text
    } else {
      const separator = forcedSeparator ?? (unit.paragraph === previousParagraph ? ' ' : '\n\n')
      output += `${separator}${unit.text}`
    }
    previousParagraph = unit.paragraph
  }
  return output.trim()
}

function partitionReadableUnits(
  units: readonly ReadableUnit[],
  count: number,
  forcedSeparator?: string,
): string[] {
  if (units.length === 0) return []
  const groupCount = Math.min(count, units.length)
  if (groupCount <= 1) return [joinReadableUnits(units, forcedSeparator)]

  const groups: ReadableUnit[][] = []
  let index = 0
  let remainingWeight = units.reduce((sum, unit) => sum + unit.text.length + 1, 0)

  for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
    const groupsLeft = groupCount - groupIndex
    const maxEnd = units.length - (groupsLeft - 1)
    const target = remainingWeight / groupsLeft
    const first = units[index]
    if (first === undefined) break
    let end = index + 1
    let weight = first.text.length + 1

    while (end < maxEnd) {
      const next = units[end]
      if (next === undefined || weight >= target) break
      weight += next.text.length + 1
      end += 1
    }

    groups.push(units.slice(index, end))
    remainingWeight -= weight
    index = end
  }

  return groups.map((group) => joinReadableUnits(group, forcedSeparator))
}

/**
 * Split text into `parts` readable pieces without cutting a sentence.
 *
 * Two or more paragraphs are kept whole and grouped (never split mid-paragraph); a single
 * paragraph falls back to whole sentences. A sentence is never cut, so the result may contain
 * fewer than `parts` pieces when the text is too short.
 */
export function splitReadableParts(text: string, parts: number): string[] {
  const count = Number.isFinite(parts) && parts > 1 ? Math.floor(parts) : 0
  if (count < 2 || !text.trim()) return [text]

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
  if (paragraphs.length === 0) return [text]

  // Multiple paragraphs: never break paragraph logic to hit an exact part count.
  // The result may contain fewer than `count` pieces when the chapter is short.
  if (paragraphs.length >= 2) {
    return partitionReadableUnits(
      paragraphs.map((paragraph, index) => ({ text: paragraph, paragraph: index })),
      Math.min(count, paragraphs.length),
      '\n\n',
    )
  }

  // A single paragraph: fall back to whole-sentence boundaries so the text stays readable.
  const sentences: ReadableUnit[] = []
  paragraphs.forEach((paragraph, paragraphIndex) => {
    for (const sentence of splitSentenceUnits(paragraph)) {
      sentences.push({ text: sentence, paragraph: paragraphIndex })
    }
  })
  if (sentences.length < 2) return [text]
  return partitionReadableUnits(sentences, count)
}
