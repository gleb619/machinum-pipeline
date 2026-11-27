import { describe, expect, it } from 'vitest'
import {
  compactValue,
  deepEqual,
  diffExchange,
  diffLines,
  diffPart,
  diffValues,
  extractTags,
} from './exchange-diff'

describe('exchange-diff', () => {
  it('collapses identical branches to one same row', () => {
    const rows = diffValues({ a: 1, b: { c: 2 } }, { a: 1, b: { c: 2 } })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.kind).toBe('same')
  })

  it('diffs object keys into added / removed / changed rows', () => {
    const rows = diffValues(
      { text: 'hello world', gone: true, stable: 1 },
      { text: 'hello world!', fresh: ['x'], stable: 1 },
      'item',
    )
    const byPath = new Map(rows.map((row) => [row.path, row]))
    expect(byPath.get('item.text')?.kind).toBe('changed')
    expect(byPath.get('item.gone')?.kind).toBe('removed')
    expect(byPath.get('item.fresh')?.kind).toBe('added')
    expect(byPath.get('item.stable')?.kind).toBe('same')
  })

  it('walks nested objects and arrays with readable paths', () => {
    const rows = diffValues(
      { meta: { chapterId: 'ch-1', tags: ['a', 'b'] } },
      { meta: { chapterId: 'ch-2', tags: ['a', 'c'] } },
    )
    const paths = rows.map((row) => row.path)
    expect(paths).toContain('meta.chapterId')
    expect(paths).toContain('meta.tags[1]')
    expect(rows.find((row) => row.path === 'meta.chapterId')?.kind).toBe('changed')
    expect(rows.find((row) => row.path === 'meta.tags[1]')?.kind).toBe('changed')
  })

  it('matches keyed arrays by name instead of position', () => {
    const rows = diffPart(
      'variables',
      [
        { name: 'chapter', value: 1 },
        { name: 'scratch', value: 'x' },
      ],
      [
        { name: 'chapter', value: 2 },
        { name: 'answer', value: 'y' },
      ],
    )
    const byPath = new Map(rows.rows.map((row) => [row.path, row]))
    expect(byPath.get('variables[name=chapter].value')?.kind).toBe('changed')
    expect(byPath.get('variables[name=scratch]')?.kind).toBe('removed')
    expect(byPath.get('variables[name=answer]')?.kind).toBe('added')
    expect(rows).toMatchObject({ changed: 1, removed: 1, added: 1, hasChanges: true })
  })

  it('falls back to line diff for multi-line strings', () => {
    const rows = diffLines('one\ntwo\nthree', 'one\nTWO\nthree')
    expect(rows.map((row) => row.kind)).toEqual(['same', 'removed', 'added', 'same'])
    expect(rows[1]?.before).toBe('two')
    expect(rows[2]?.after).toBe('TWO')
    // Real LCS: the shared tail stays one `same` row, not remove-all/add-all.
    const removed = diffLines('a\nb\nc', 'a\nc')
    expect(removed.map((row) => row.kind)).toEqual(['same', 'removed', 'same'])
  })

  it('emits line rows when a changed value is multi-line', () => {
    const rows = diffValues('a\nb', 'a\nc')
    expect(rows.some((row) => row.kind === 'removed')).toBe(true)
    expect(rows.some((row) => row.kind === 'added')).toBe(true)
  })

  it('diffs all three exchange parts', () => {
    const parts = diffExchange(
      { item: { text: 'a' }, meta: { m: 1 }, variables: [] },
      { item: { text: 'b' }, meta: { m: 1 }, variables: [{ name: 'v', value: 1 }] },
    )
    expect(parts.map((part) => part.part)).toEqual(['item', 'meta', 'variables'])
    expect(parts[0]?.hasChanges).toBe(true)
    expect(parts[1]?.hasChanges).toBe(false)
    expect(parts[2]?.added).toBe(1)
  })

  it('deepEqual handles nested values, bigint and NaN', () => {
    expect(deepEqual({ a: [1, 2] }, { a: [1, 2] })).toBe(true)
    expect(deepEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
    expect(deepEqual(1n, 1n)).toBe(true)
    expect(deepEqual(Number.NaN, Number.NaN)).toBe(true)
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
  })

  it('extracts JSON tags as badges, deduped and depth-limited', () => {
    const tags = extractTags({
      name: 'item',
      item: { type: 'chapter', nested: { kind: 'text', id: 'ch-1' } },
      variables: [{ name: 'chapter', qualifier: 'global', value: 3 }],
    })
    expect(tags.map((tag) => `${tag.key}:${tag.label}`)).toEqual([
      'name:item',
      'type:chapter',
      'kind:text',
      'id:ch-1',
      'name:chapter',
      'qualifier:global',
    ])
    expect(tags[0]?.path).toBe('name')
    expect(tags[1]?.path).toBe('item.type')
    expect(extractTags({ name: 'a' }, 1)).toHaveLength(1)
    expect(extractTags('plain string')).toEqual([])
  })

  it('compacts values for diff rows', () => {
    expect(compactValue({ a: 1 })).toBe('{ "a": 1 }')
    expect(compactValue(undefined)).toBe('undefined')
    expect(compactValue('x'.repeat(200)).endsWith('\u2026')).toBe(true)
  })
})
