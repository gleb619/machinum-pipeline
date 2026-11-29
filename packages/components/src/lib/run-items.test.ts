import { describe, expect, it } from 'vitest'
import { parseRunEventLine } from './run-events'
import {
  exchangeItems,
  itemLabel,
  pushedItemEntries,
  stepItemCount,
  stepItemEntries,
} from './run-items'

function rows(...payloads: Array<Record<string, unknown>>): ReturnType<typeof parseRunEventLine>[] {
  return payloads.map((payload, index) => parseRunEventLine(JSON.stringify(payload), index, null))
}

describe('exchangeItems', () => {
  it('prefers the items array over the single item', () => {
    expect(exchangeItems({ item: { id: 'a' }, items: [{ id: 'b' }, { id: 'c' }] })).toEqual([
      { id: 'b' },
      { id: 'c' },
    ])
  })

  it('wraps a lone item and ignores a shapeless exchange', () => {
    expect(exchangeItems({ item: { id: 'a' } })).toEqual([{ id: 'a' }])
    expect(exchangeItems({ meta: {} })).toEqual([])
    expect(exchangeItems(null)).toEqual([])
    expect(exchangeItems('nope')).toEqual([])
  })
})

describe('stepItemEntries', () => {
  const trace = {
    before: { id: 'e1', item: { chapterId: 'c1' }, meta: {} },
    after: { id: 'e2', items: [{ chapterId: 'c1' }, { chapterId: 'c2' }], meta: {} },
  }

  it('splits the traced exchanges into in/out rows keyed by side', () => {
    const sides = stepItemEntries(trace, 'demo#1')
    expect(sides.in.map((entry) => entry.id)).toEqual(['demo#1:in:0'])
    expect(sides.out.map((entry) => entry.id)).toEqual(['demo#1:out:0', 'demo#1:out:1'])
    expect(sides.out.map((entry) => entry.side)).toEqual(['out', 'out'])
    expect(sides.in[0]?.stepId).toBe('demo#1')
  })

  it('returns empty sides when the step was never traced', () => {
    const sides = stepItemEntries(null, 'demo#1')
    expect(sides).toEqual({ in: [], out: [] })
    expect(stepItemEntries(undefined, 'demo#1')).toEqual({ in: [], out: [] })
  })
})

describe('stepItemCount', () => {
  const stats = { kept: 3, dropped: 1 }

  it('counts the exchange items it can see', () => {
    const trace = { before: { item: {} }, after: { items: [{}, {}, {}] } }
    expect(stepItemCount(trace, 'before', stats)).toBe(1)
    expect(stepItemCount(trace, 'after', stats)).toBe(3)
  })

  it('falls back to the filter stats when there is no exchange', () => {
    expect(stepItemCount(null, 'before', stats)).toBe(4)
    expect(stepItemCount(null, 'after', stats)).toBe(3)
  })

  it('reports unknown instead of inventing a count', () => {
    expect(stepItemCount(null, 'after', null)).toBeNull()
    expect(stepItemCount(null, 'after', { dropped: 2 })).toBeNull()
  })
})

describe('pushedItemEntries', () => {
  it('reads the envelopes that POST /api/runs/:id/items appends to the stream', () => {
    const entries = pushedItemEntries(
      rows(
        { type: 'started', ts: '2026-11-29T12:00:00.000Z', runId: 'r1' },
        {
          item: { text: 'hello' },
          meta: { source: 'http', timestamp: '2026-11-29T12:00:01.000Z' },
        },
        { id: 'x9', items: [{ text: 'a' }, { text: 'b' }], stepId: 'demo#2', meta: {} },
      ),
    )
    expect(entries.map((entry) => entry.side)).toEqual(['push', 'push', 'push'])
    expect(entries.map((entry) => entry.stepId)).toEqual([null, 'demo#2', 'demo#2'])
    expect(entries[0]?.payload).toEqual({ text: 'hello' })
    // A single-item envelope keeps the exchange id; a batch gets positional ids.
    expect(entries[0]?.id).toBe('push#0')
    expect(entries[1]?.id).toBe('x9#0')
    // The envelope has no `ts` of its own, so the pushed timestamp comes from its meta.
    expect(entries[0]?.ts).toBe('2026-11-29T12:00:01.000Z')
  })

  it('ignores lifecycle rows', () => {
    expect(pushedItemEntries(rows({ type: 'step-done', stepId: 'demo#1' }))).toEqual([])
  })
})

describe('itemLabel', () => {
  const entry = (payload: unknown, meta: Record<string, unknown> = {}) => ({
    id: 'i',
    payload,
    meta,
    stepId: null,
    ts: '',
    side: 'push' as const,
  })

  it('prefers the domain ids on the exchange meta', () => {
    expect(itemLabel(entry({ text: 'x' }, { chapterId: 'ch-1', paragraphId: 'p-2' }))).toBe('ch-1')
    expect(itemLabel(entry({ text: 'x' }, { paragraphId: 'p-2' }))).toBe('p-2')
  })

  it('falls back to a name on the item, then a JSON preview', () => {
    expect(itemLabel(entry({ title: 'Chapter One' }))).toBe('Chapter One')
    expect(itemLabel(entry({ name: 'raw' }))).toBe('raw')
    // A chunk/paragraph object without its own meta still names itself through its domain id.
    expect(itemLabel(entry({ chapterId: 'ch-9', text: 'x' }))).toBe('ch-9')
    expect(itemLabel(entry({ paragraphId: 'p-9' }))).toBe('p-9')
    expect(itemLabel(entry('plain string'))).toBe('plain string')
    expect(itemLabel(entry({ long: 'x'.repeat(200) }))).toMatch(/^.{77}…$/)
  })
})
