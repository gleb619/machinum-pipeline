import { Runner, definePipeline, itemOf, registry, toExchange } from '@mt/core'
import type { Envelope, GlobalContext, ParsedUri } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'

/**
 * End-to-end filter wiring through the real DSL, the real builtin registry and the engine:
 * an inline `.filter(cb)` step followed by a named `.subflow('filter://…')` alias, so the
 * `series-filter` chain (`filter://series-filter` → `chapter-longer-than-avg?factor=1.5`)
 * is exercised in a running pipeline, not only through `resolveFilter()`.
 */

const written: Array<{ id: string; item: unknown }> = []
const chapters: Array<{ id: string; item: string }> = []

registry.registerSource('filters-it-src', (uri: ParsedUri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const chapter of chapters) yield { id: chapter.id, item: chapter.item, meta: {} }
  },
  async *resume() {
    for (const chapter of chapters) yield { id: chapter.id, item: chapter.item, meta: {} }
  },
}))

registry.registerTarget('filters-it-target', (uri: ParsedUri) => ({
  uri: uri.raw,
  async open() {
    written.length = 0
  },
  async write(env: Envelope<unknown>) {
    written.push({ id: env.id, item: itemOf(env) })
  },
  async close() {},
}))

const globalContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-filters-integration' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: {},
  env: {},
}

/** A chapter body of exactly `length` characters (no H1, so the body is the whole item). */
function chapter(length: number): string {
  return 'x'.repeat(length)
}

describe('filter pipeline integration', () => {
  it('runs inline .filter(cb) then the series-filter alias through the engine', async () => {
    chapters.length = 0
    chapters.push(
      { id: 'ch-1', item: chapter(10) },
      { id: 'ch-2', item: chapter(10) },
      { id: 'ch-3', item: chapter(40) },
      { id: 'ch-drop', item: `DROP ${chapter(200)}` },
    )

    const pipeline = definePipeline({ id: 'filters-it' })
      .from('filters-it-src://in')
      .filter((ex) => {
        const item = itemOf(ex)
        return typeof item === 'string' && !item.startsWith('DROP')
      })
      .subflow('filter://series-filter')
      .to('filters-it-target://out')

    await new Runner(pipeline, globalContext).start()

    // The inline step drops the DROP chapter before the alias sees the stream, so the
    // series-filter mean is over 10, 10, 40 -> threshold 30 and only ch-3 survives.
    expect(written.map((entry) => entry.id)).toEqual(['ch-3'])
    expect(written[0] && itemOf(toExchange(written[0]))).toBe(chapter(40))
  })
})
