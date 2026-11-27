import { prettyJson } from './run-detail'

/**
 * Key-aware diff for replay snapshots (`debug.json` before/after exchanges).
 *
 * Objects and arrays are walked by key (arrays of keyed records — variables — are matched by
 * `name`/`id`, not by position), so the UI can point at `item.text` or `variables[chapter].value`
 * instead of dumping two JSON blobs. Multi-line strings fall back to a line diff. No dependency:
 * the line diff is a plain LCS table.
 */

export type ExchangePart = 'item' | 'meta' | 'variables'
export type DiffKind = 'same' | 'added' | 'removed' | 'changed'

/** One renderable diff row; `label` is the key/lines shown to the reader. */
export interface DiffRow {
  kind: DiffKind
  /** Dotted path from the part root, e.g. `text` or `variables[chapter].value`. */
  path: string
  /** Short display label, e.g. `text` or `line 3`. */
  label: string
  before?: unknown
  after?: unknown
}

export interface PartDiff {
  part: ExchangePart
  rows: DiffRow[]
  added: number
  removed: number
  changed: number
  unchanged: number
  hasChanges: boolean
}

/** A JSON tag worth surfacing as a badge (`"name": "item"`, `"type": "tool"`, …). */
export interface TagBadge {
  key: string
  label: string
  path: string
}

/** Exchange shape accepted by `diffExchange`; `DebugExchange` is structurally compatible. */
export interface ExchangeLike {
  item?: unknown
  meta?: unknown
  variables?: unknown
}

export const EXCHANGE_PARTS: readonly ExchangePart[] = ['item', 'meta', 'variables']

const TAG_KEYS: ReadonlySet<string> = new Set([
  'name',
  'type',
  'kind',
  'tag',
  'id',
  'qualifier',
  'role',
])

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Structural equality that also handles bigint/NaN via `Object.is`. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    return a.every((entry, index) => deepEqual(entry, b[index]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    return keys.every((key) => key in b && deepEqual(a[key], b[key]))
  }
  return false
}

function labelFor(path: string): string {
  if (path.length === 0) return 'value'
  return path.split('.').at(-1) ?? path
}

function cell(table: ReadonlyArray<ReadonlyArray<number>>, i: number, j: number): number {
  return table[i]?.[j] ?? 0
}

/** Line diff (LCS) for multi-line strings; rows carry the source line in `before`/`after`. */
export function diffLines(before: string, after: string, path = ''): DiffRow[] {
  const left = before.split('\n')
  const right = after.split('\n')
  const table: number[][] = Array.from({ length: left.length + 1 }, () =>
    new Array<number>(right.length + 1).fill(0),
  )
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const row = table[i]
    if (!row) continue
    for (let j = right.length - 1; j >= 0; j -= 1) {
      row[j] =
        left[i] === right[j]
          ? cell(table, i + 1, j + 1) + 1
          : Math.max(cell(table, i + 1, j), cell(table, i, j + 1))
    }
  }
  const rows: DiffRow[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    const a = left[i] ?? ''
    const b = right[j] ?? ''
    if (a === b) {
      rows.push({ kind: 'same', path, label: `line ${i + 1}`, before: a, after: b })
      i += 1
      j += 1
    } else if (cell(table, i + 1, j) >= cell(table, i, j + 1)) {
      rows.push({ kind: 'removed', path, label: `line ${i + 1}`, before: a })
      i += 1
    } else {
      rows.push({ kind: 'added', path, label: `line ${j + 1}`, after: b })
      j += 1
    }
  }
  while (i < left.length) {
    rows.push({ kind: 'removed', path, label: `line ${i + 1}`, before: left[i] })
    i += 1
  }
  while (j < right.length) {
    rows.push({ kind: 'added', path, label: `line ${j + 1}`, after: right[j] })
    j += 1
  }
  return rows
}

/** Key used to pair entries of a keyed array (variables), or `null` for index pairing. */
function entryKey(entry: unknown): string | null {
  if (!isPlainObject(entry)) return null
  const name = entry.name
  if (typeof name === 'string' && name.length > 0) return `name=${name}`
  const id = entry.id
  if (typeof id === 'string' && id.length > 0) return `id=${id}`
  return null
}

function diffArrays(before: unknown[], after: unknown[], path: string): DiffRow[] {
  const beforeKeys = before.map(entryKey)
  const afterKeys = after.map(entryKey)
  const keyed = [...beforeKeys, ...afterKeys].every((key) => key !== null)
  // Uniqueness is per side: the same key legitimately appears once on each side.
  const unique =
    new Set(beforeKeys).size === beforeKeys.length && new Set(afterKeys).size === afterKeys.length
  if (keyed && unique) {
    const beforeByKey = new Map<string, unknown>()
    before.forEach((entry, index) => beforeByKey.set(beforeKeys[index] ?? '', entry))
    const afterByKey = new Map<string, unknown>()
    after.forEach((entry, index) => afterByKey.set(afterKeys[index] ?? '', entry))
    const rows: DiffRow[] = []
    for (const [key, entry] of beforeByKey) {
      const childPath = `${path}[${key}]`
      if (!afterByKey.has(key)) {
        rows.push({ kind: 'removed', path: childPath, label: key, before: entry })
      } else {
        rows.push(...diffValues(entry, afterByKey.get(key), childPath))
      }
    }
    for (const [key, entry] of afterByKey) {
      if (!beforeByKey.has(key)) {
        rows.push({ kind: 'added', path: `${path}[${key}]`, label: key, after: entry })
      }
    }
    return rows
  }
  const rows: DiffRow[] = []
  const length = Math.max(before.length, after.length)
  for (let index = 0; index < length; index += 1) {
    const childPath = `${path}[${index}]`
    if (index >= before.length) {
      rows.push({ kind: 'added', path: childPath, label: `[${index}]`, after: after[index] })
    } else if (index >= after.length) {
      rows.push({ kind: 'removed', path: childPath, label: `[${index}]`, before: before[index] })
    } else {
      rows.push(...diffValues(before[index], after[index], childPath))
    }
  }
  return rows
}

/**
 * Compare two values and flatten the result into rows. Identical branches collapse to one `same`
 * row; objects/arrays recurse; multi-line strings become line rows.
 */
export function diffValues(before: unknown, after: unknown, path = ''): DiffRow[] {
  if (deepEqual(before, after)) {
    return [{ kind: 'same', path, label: labelFor(path), before, after }]
  }
  if (typeof before === 'string' && typeof after === 'string') {
    if (before.includes('\n') || after.includes('\n')) return diffLines(before, after, path)
    return [{ kind: 'changed', path, label: labelFor(path), before, after }]
  }
  if (isPlainObject(before) && isPlainObject(after)) {
    const rows: DiffRow[] = []
    for (const [key, value] of Object.entries(before)) {
      const childPath = path ? `${path}.${key}` : key
      if (!(key in after)) {
        rows.push({ kind: 'removed', path: childPath, label: key, before: value })
      } else {
        rows.push(...diffValues(value, after[key], childPath))
      }
    }
    for (const [key, value] of Object.entries(after)) {
      if (!(key in before)) {
        rows.push({ kind: 'added', path: path ? `${path}.${key}` : key, label: key, after: value })
      }
    }
    return rows
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    return diffArrays(before, after, path)
  }
  if (before === undefined) return [{ kind: 'added', path, label: labelFor(path), after }]
  if (after === undefined) return [{ kind: 'removed', path, label: labelFor(path), before }]
  return [{ kind: 'changed', path, label: labelFor(path), before, after }]
}

/** Diff one exchange part and count row kinds for the summary chips. */
export function diffPart(part: ExchangePart, before: unknown, after: unknown): PartDiff {
  const rows = diffValues(before, after, part)
  const count = (kind: DiffKind) => rows.filter((row) => row.kind === kind).length
  return {
    part,
    rows,
    added: count('added'),
    removed: count('removed'),
    changed: count('changed'),
    unchanged: count('same'),
    hasChanges: rows.some((row) => row.kind !== 'same'),
  }
}

/** Diff all three exchange parts (`item`, `meta`, `variables`). */
export function diffExchange(before?: ExchangeLike, after?: ExchangeLike): PartDiff[] {
  return EXCHANGE_PARTS.map((part) => diffPart(part, before?.[part], after?.[part]))
}

/**
 * Collect JSON tags (`name`, `type`, `kind`, `tag`, `id`, `qualifier`, `role`) so the view can
 * render them as badges. Deduped by `key=value`, depth-limited.
 */
export function extractTags(value: unknown, max = 8): TagBadge[] {
  const out: TagBadge[] = []
  const seen = new Set<string>()
  const walk = (node: unknown, path: string, depth: number): void => {
    if (out.length >= max || depth > 3 || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${index}]`, depth + 1))
      return
    }
    if (!isPlainObject(node)) return
    for (const [key, entry] of Object.entries(node)) {
      const scalar =
        typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean'
      if (TAG_KEYS.has(key) && scalar) {
        const label = String(entry)
        const dedupe = `${key}=${label}`
        if (!seen.has(dedupe)) {
          seen.add(dedupe)
          out.push({ key, label, path: path ? `${path}.${key}` : key })
        }
        continue
      }
      walk(entry, path ? `${path}.${key}` : key, depth + 1)
    }
  }
  walk(value, '', 0)
  return out
}

/** Single-line, bounded text used inside diff rows. */
export function compactValue(value: unknown, max = 160): string {
  const text = value === undefined ? 'undefined' : prettyJson(value).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}\u2026` : text
}
