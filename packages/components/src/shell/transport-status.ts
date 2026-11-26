import type { LiveState, LiveTier } from '../lib/transport/live'

/**
 * Tier presentation for the status bar segment and its modal (T442).
 *
 * One mapping so the footer glyph, the tooltip and the modal heading can never disagree about
 * what the current tier means. Colours reuse the §5 state vocabulary (live green, degraded yellow,
 * dead gray) instead of inventing a third palette.
 */

export const TIER_GLYPH: Readonly<Record<LiveTier, string>> = {
  sse: '●',
  poll: '◐',
  offline: '○',
}

/** Word next to the glyph (footer segment and modal row). */
export const TIER_LABEL: Readonly<Record<LiveTier, string>> = {
  sse: 'sse live',
  poll: 'polling',
  offline: 'offline',
}

/** One-sentence "what is happening" per tier (modal header, footer tooltip). */
export const TIER_HINT: Readonly<Record<LiveTier, string>> = {
  sse: 'One streamed connection carries every live snapshot.',
  poll: 'SSE is refused or buffered, so snapshots arrive by long-poll.',
  offline: 'Neither transport answers; the views refresh on their own timers.',
}

export const TIER_CLASS: Readonly<Record<LiveTier, string>> = {
  sse: 'text-green-400',
  poll: 'text-yellow-400',
  offline: 'text-gray-600',
}

/** Transport state before the shell has read it (the ladder always starts at `sse`). */
export function idleLiveState(): LiveState {
  return {
    tier: 'sse',
    since: 0,
    failures: 0,
    lastError: null,
    nextUpgradeAt: null,
    lastEventAt: null,
  }
}
