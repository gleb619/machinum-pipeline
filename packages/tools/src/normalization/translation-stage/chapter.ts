import { mapConcurrent } from '@mt/core'
import { countTerms, stripTerms } from '../term-tagger.js'
import type { Glossary, GlossaryTerm } from '../term-tagger.js'
import { termIdsIn } from '../translation-prompt.js'
import { debugDump } from './debug.js'
import {
  type LineJob,
  type TranslateChapterStats,
  type TranslateLinesOptions,
  chunk,
  linePrompt,
  lines,
  promptKey,
  translateBlock,
  translateLine,
} from './lines.js'

// Translates one tagged chapter, keeping the 1:1 line mapping of the source.

/** Terms a prompt can pin: entries carrying a RU rendering. */
export function pinnedTerms(glossary: Glossary): GlossaryTerm[] {
  return glossary.terms.filter((t) => t.ru !== null && t.ru.trim() !== '')
}

/**
 * Fails loudly when a chapter with pinned glossary terms reaches the translator untagged: the
 * prompt would carry an empty glossary block and the model would transliterate on its own
 * (`Надия`, `Дойл`) instead of using the pinned forms (`Надя`, `Доул`). A chapter with no
 * occurrence of any pinned term is still fine untagged.
 */
function assertGlossaryTags(tagged: string, glossary: Glossary): void {
  const pinned = pinnedTerms(glossary)
  if (pinned.length === 0 || termIdsIn(tagged).length > 0) return
  const occurrences = countTerms(stripTerms(tagged), { terms: pinned })
  if (occurrences.size === 0) return
  throw new Error(
    `translate: ${occurrences.size} pinned glossary term(s) occur in the chapter text but no <term> tag is present; the chapter was not tagged before translation (glossary has ${pinned.length} pinned term(s))`,
  )
}

/**
 * Translates a `<term>`-tagged EN chapter. Blank lines and fenced code are kept, the first `# `
 * heading becomes `# <titleRu>`. With the default `blockLines: 1` every other line is one LLM
 * call; `blockLines > 1` groups consecutive lines into `xml`-mode requests of that size, keeps
 * the 1:1 line mapping, and falls back to per-line requests for lines a block cannot deliver.
 */
export async function translateTaggedChapter(
  tagged: string,
  opts: TranslateLinesOptions,
): Promise<string> {
  assertGlossaryTags(tagged, opts.glossary)
  const src = tagged.split('\n')
  let fence = false
  let headingDone = false
  const jobs: LineJob[] = []
  const out = [...src]
  src.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence
      return
    }
    if (fence || line.trim() === '') return
    if (!headingDone && /^#\s+/.test(line)) {
      headingDone = true
      out[index] = `# ${opts.titleRu}`
      return
    }
    jobs.push({ index, text: line })
  })

  const stats: TranslateChapterStats = { lines: jobs.length, calls: 0, fallbackLines: 0 }
  const blockLines = Math.max(1, Math.floor(opts.blockLines ?? 1))
  try {
    if (blockLines <= 1) {
      const done = mapConcurrent(lines(jobs), opts.concurrency, async (job) => ({
        index: job.index,
        ru: await translateLine(job, opts, stats),
      }))
      for await (const { index, ru } of done) out[index] = ru
    } else {
      const pending: LineJob[] = []
      for (const job of jobs) {
        const hit = opts.memo?.get(promptKey(linePrompt(job, opts)))
        if (hit !== undefined) out[job.index] = hit
        else pending.push(job)
      }
      const done = mapConcurrent(lines(chunk(pending, blockLines)), opts.concurrency, (block) =>
        translateBlock(block, opts, stats),
      )
      for await (const results of done) {
        for (const [index, ru] of results) out[index] = ru
      }
    }
  } catch (err) {
    const numbered = (ls: readonly string[]) => ls.map((l, i) => `${i + 1}|${l}`).join('\n')
    debugDump(opts.chapter, 'chapter-src', numbered(src))
    debugDump(opts.chapter, 'chapter-partial', numbered(out))
    throw err
  } finally {
    opts.onStats?.(stats)
  }
  return out.join('\n')
}
