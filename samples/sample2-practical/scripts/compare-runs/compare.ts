import { loadRun, summarize } from './chapters.js'
import { buildMarkdown } from './render.js'
import type { CompareOptions, CompareResult } from './types.js'

/**
 * Build the markdown report for two run directories. Pure apart from reading the two trees;
 * never writes anything.
 */
export async function compareRuns(options: CompareOptions): Promise<CompareResult> {
  const [a, b] = await Promise.all([loadRun(options.a), loadRun(options.b)])
  const defects = { a: summarize(a), b: summarize(b), total: 0 }
  defects.total = defects.a.hard + defects.b.hard
  return { markdown: buildMarkdown(a, b, defects), defects }
}
