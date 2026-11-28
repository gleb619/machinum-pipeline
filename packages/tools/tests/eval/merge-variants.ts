import type { RecordedReply } from './score.js'

/**
 * Degraded recordings used by the eval gate to prove a merge is (or is not) visible.
 *
 * Every builder starts from a committed, in-tolerance recording and changes only its paragraph
 * slots, so the numbers a case reports stay tied to the fixture text instead of a literal that
 * drifts when the fixture is edited.
 */

/** Non-empty body lines of a fixture, i.e. the paragraph slots its recording has to fill. */
export function paragraphLines(en: string): string[] {
  let headingDone = false
  return en.split('\n').filter((line) => {
    if (line.trim() === '') return false
    if (!headingDone && /^#\s+/.test(line)) {
      headingDone = true
      return false
    }
    return true
  })
}

/** Fuse the slots at `index` and `index + 1`: one merged line, one slot lost. */
export function mergeSlots(reply: RecordedReply, index: number): RecordedReply {
  const slots = reply.paragraphs
  const merged = `${slots[index] ?? ''} ${slots[index + 1] ?? ''}`.trim()
  return { ...reply, paragraphs: [...slots.slice(0, index), merged, ...slots.slice(index + 2)] }
}

/**
 * Re-wrap one slot into two output lines at its first sentence break — what a model does with a
 * 400+ char paragraph. The slot count is unchanged, so only the line structure reports it.
 */
export function rewrapSlot(reply: RecordedReply, index: number): RecordedReply {
  const slots = [...reply.paragraphs]
  const slot = slots[index] ?? ''
  const breakAfter = slot.indexOf('. ') + 1
  slots[index] =
    breakAfter === 0 ? slot : `${slot.slice(0, breakAfter)}\n${slot.slice(breakAfter + 1)}`
  return { ...reply, paragraphs: slots }
}

/**
 * Merge two short slots while splitting the long one, so the slot count is preserved and the
 * re-wrapped text still lands in one paragraph per source line. This is the shape no structural
 * metric can see; the blank-slot and extra-slot checks have nothing to report.
 */
export function slotPreservingMerge(reply: RecordedReply): RecordedReply {
  const slots = reply.paragraphs
  const long = slots[1] ?? ''
  const breakAfter = long.indexOf('. ') + 1
  const head = breakAfter === 0 ? long : long.slice(0, breakAfter)
  const tail = breakAfter === 0 ? '' : long.slice(breakAfter + 1)
  const merged = `${slots[4] ?? ''} ${slots[5] ?? ''}`
  return {
    ...reply,
    paragraphs: [slots[0] ?? '', head, tail, ...slots.slice(2, 4), merged, ...slots.slice(6)],
  }
}

/**
 * Replace a slot's glossary RU form with the untranslated source spelling, the way a fused line
 * comes back when the model drops the name into the narration it just swallowed.
 */
export function leakSourceName(reply: RecordedReply, index: number, source: string): RecordedReply {
  const slots = [...reply.paragraphs]
  const slot = slots[index] ?? ''
  slots[index] = `${source} ${slot.replace('Аэл ', '')}`
  return { ...reply, paragraphs: slots }
}
