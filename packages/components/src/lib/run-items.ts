import type { RunEventLine } from './run-events'

/**
 * Item inspector model (layout.md §10.10, bottom region).
 *
 * Two shipped sources carry per-step items:
 * - `inspect.trace[].before/after` — the exchange that entered/left a traced step
 *   (`RunStepTrace`; `items` is runtime-only and never persisted, so a trace row proves **one**
 *   item per side).
 * - `POST /api/runs/:id/items` — appends an `{ item, items?, meta }` envelope to `events.jsonl`,
 *   so the same SSE stream that feeds the event log also delivers pushed items.
 *
 * `GET /api/runs/:id/items?step=…` (the paginated list §10.10 names) is not shipped: the route is
 * POST-only. The counts below therefore report `null` (= unknown) instead of guessing.
 */

export interface RunItemEntry {
  /** Exchange id when the payload carries one, else a stable `#<n>` position. */
  id: string
  payload: unknown
  meta: Record<string, unknown>
  stepId: string | null
  ts: string
  /** Which side of the step this entry came from. */
  side: 'in' | 'out' | 'push'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Every item of an exchange: the `items` array when present, otherwise the single `item`. */
export function exchangeItems(exchange: unknown): unknown[] {
  const record = asRecord(exchange)
  if (!record) return []
  if (Array.isArray(record.items)) return record.items
  return record.item === undefined ? [] : [record.item]
}

/** `true` when an event payload is an item envelope (`{ item }` / `{ items }`), not a lifecycle event. */
function isItemEnvelope(payload: Record<string, unknown>): boolean {
  return 'item' in payload || Array.isArray(payload.items)
}

/**
 * Items pushed through `POST /api/runs/:id/items`, in arrival order.
 *
 * Envelopes carry no `stepId` of their own, so a pushed item is attributed to the event's step when
 * the engine recorded one and to `null` otherwise (the inspector then shows it as unassigned).
 */
export function pushedItemEntries(lines: readonly RunEventLine[]): RunItemEntry[] {
  const out: RunItemEntry[] = []
  for (const line of lines) {
    const payload = line.payload
    if (!payload || !isItemEnvelope(payload)) continue
    const items = exchangeItems(payload)
    const meta = asRecord(payload.meta) ?? {}
    const stepId = asString(payload.stepId) || line.stepId || null
    const ts = line.ts || asString(meta.timestamp)
    items.forEach((item, index) => {
      const envelopeId = asString(payload.id)
      out.push({
        id:
          envelopeId.length > 0 && items.length === 1
            ? envelopeId
            : `${envelopeId || 'push'}#${index}`,
        payload: item,
        meta,
        stepId,
        ts,
        side: 'push',
      })
    })
  }
  return out
}

/** Side entries (in/out) of one traced step. */
export function stepItemEntries(
  trace: { before?: unknown; after?: unknown } | null | undefined,
  stepId: string,
): { in: RunItemEntry[]; out: RunItemEntry[] } {
  const side = (exchange: unknown, kind: 'in' | 'out'): RunItemEntry[] =>
    exchangeItems(exchange).map((payload, index) => ({
      id: `${stepId}:${kind}:${index}`,
      payload,
      meta: asRecord(asRecord(exchange)?.meta) ?? {},
      stepId,
      ts: asString(asRecord(exchange)?.ts),
      side: kind,
    }))
  return { in: side(trace?.before, 'in'), out: side(trace?.after, 'out') }
}

/** Item counts; `null` means the backend recorded nothing for that side (shown as `—`). */
export function stepItemCount(
  trace: { before?: unknown; after?: unknown } | null | undefined,
  side: 'before' | 'after',
  stats: { kept?: number; dropped?: number } | null,
): number | null {
  const items = exchangeItems(trace ? (side === 'before' ? trace.before : trace.after) : null)
  if (items.length > 0) return items.length
  if (stats && typeof stats.kept === 'number')
    return side === 'before' ? stats.kept + (stats.dropped ?? 0) : stats.kept
  return null
}

/** Short human label for an item: chapter/paragraph ids first, then a JSON preview. */
export function itemLabel(entry: RunItemEntry): string {
  const meta = entry.meta
  for (const key of ['chapterId', 'paragraphId', 'lineId']) {
    const value = asString(meta[key])
    if (value.length > 0) return value
  }
  const record = asRecord(entry.payload)
  if (record) {
    // `id`/`title` name the item itself; the domain ids name it when it carries no id of its own.
    for (const key of ['title', 'name', 'id', 'chapter', 'chapterId', 'paragraphId']) {
      const value = asString(record[key])
      if (value.length > 0) return value
    }
  }
  const text = typeof entry.payload === 'string' ? entry.payload : JSON.stringify(entry.payload)
  if (typeof text !== 'string') return '—'
  return text.length > 80 ? `${text.slice(0, 77)}…` : text
}
