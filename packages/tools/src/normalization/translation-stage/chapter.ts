import { mapConcurrent } from '@mt/core'
import type { Glossary, GlossaryTerm } from '../term-tagger.js'
import { resolveGlossaryAtChapter } from '../term-timeline.js'
import { usedTermIds } from '../translation-prompt.js'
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
 * Number of glossary entries this chapter's prompts inject: the terms its text uses
 * ({@link usedTermIds}) plus the locked terms, each counted once. The glossary is first
 * resolved at `chapter`, so a not-yet-introduced term is excluded exactly as the prompt
 * builder excludes it.
 */
export function injectedTermCount(text: string, glossary: Glossary, chapter: number): number {
  const resolved = resolveGlossaryAtChapter(glossary, chapter)
  const present = new Set(resolved.terms.map((t) => t.id))
  const usedIds = new Set(usedTermIds(text, resolved).filter((id) => present.has(id)))
  const locked = resolved.terms.filter((t) => t.locked === true && !usedIds.has(t.id))
  return usedIds.size + locked.length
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

  const stats: TranslateChapterStats = {
    lines: jobs.length,
    calls: 0,
    cacheHits: 0,
    fallbackLines: 0,
  }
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
        if (hit !== undefined) {
          out[job.index] = hit
          stats.cacheHits += 1
        } else {
          pending.push(job)
        }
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
