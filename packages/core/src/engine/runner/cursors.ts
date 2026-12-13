import type { Logger, RunContext, RunEvents } from '../../types.js'
import type { OpenTarget } from './types.js'

export interface CursorClampDeps {
  openTargets: OpenTarget[]
  runContext: RunContext | null
  stepRunContext: (runContext: RunContext, stepId: string) => RunContext
  events: RunEvents
  logger: () => Logger
}

/**
 * Clamp every tracked source cursor to the output its target has durably committed
 * (UC015/UC016): a persisted cursor ahead of durable target output would make a
 * crash resume skip items whose output never reached disk. The cursor counts SOURCE
 * ITEMS, so the committed write count is mapped through each write's source span —
 * a fan-out's outputs must all commit before their item counts as done. Append-style
 * targets checkpoint each flushed write and align their staging to `resumeCursor` on
 * resume; targets that only publish on `close()` omit `checkpoint()`, so their
 * cursors stay at the value they had when the target opened and resume replays.
 */
export async function clampCursorsToCommitted(deps: CursorClampDeps): Promise<void> {
  const { openTargets, runContext, stepRunContext, events, logger } = deps
  if (!runContext) return
  for (const entry of openTargets) {
    let committed = 0
    try {
      committed =
        (await entry.target.checkpoint?.({
          run: stepRunContext(runContext, entry.stepId),
          events,
        })) ?? 0
    } catch (error) {
      logger().warn(`Target checkpoint() failed, cursor not advanced: ${error}`)
      committed = 0
    }
    entry.node.cursorWrites = entry.baseWrites + committed
    const safe = entry.sourceStart + committedSourceItems(entry, committed)
    if (typeof entry.node.cursor === 'number' && entry.node.cursor > safe) {
      entry.node.cursor = safe
    }
  }
}

/**
 * Source items fully committed among the target's first `committed` writes.
 *
 * Writes are in source order, so the first uncommitted output's `from` is the frontier: every
 * item before it is complete, the item at it may still have output in flight. When all pulled
 * outputs are committed, the frontier is the highest item a written envelope completed (or,
 * without completion markers, the highest item an envelope covered). Committed spans are
 * dropped: no later write can refer back to them.
 */
function committedSourceItems(entry: OpenTarget, committed: number): number {
  const written = Math.max(0, Math.floor(committed) - entry.trimmed)
  const committedEnd = Math.min(written, entry.spans.length)
  const next = entry.spans[written]
  let frontier = 0
  if (next) {
    frontier = next.from
  } else {
    // Every committed envelope is tagged nowhere near this write, or the whole prefix is
    // committed: fall back to what the committed spans themselves prove.
    for (let index = 0; index < committedEnd; index++) {
      const span = entry.spans[index]
      if (!span) continue
      frontier = Math.max(frontier, span.from)
      if (span.through !== null) frontier = Math.max(frontier, span.through + 1)
    }
  }
  if (committedEnd > 0) {
    entry.spans.splice(0, committedEnd)
    entry.trimmed += committedEnd
  }
  return frontier
}
