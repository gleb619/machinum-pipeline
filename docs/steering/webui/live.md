# Live feed (`api/live/*`, T441)

← [@mt/webui](../webui.md)

One multiplexed feed for everything the admin UI used to poll. Both transports serve the *same*
absolute-snapshot events from the same cursor, so switching between them loses and repeats nothing.

## Server

- `server/utils/live-events.ts` — cursor bus: every `publish(topic, type, data)` gets a monotonic `id`;
  a 200-event ring keeps replay for `after(since)`, subscribers get live events, and
  `wait(since, topics, timeoutMs)` is the long-poll primitive. `hasGap(since)` is true when `since` is
  ahead of the server (restart) or behind the ring.
- `server/utils/live-runs.ts` — one shared ticker per served project root snapshots `.mt/runs`
  (`id`, `state`, `started`, `rev`) every `MT_LIVE_WATCH_MS` (1000) and publishes topic `runs` only
  when the snapshot string changed. `rev` is the `mtimeMs:size` fingerprint of `state.json`,
  `events.jsonl` and `logs/`, so a view refetches only when a run's files actually moved. The ticker
  starts with the first subscriber and stops with the last one — no lifecycle hook in Nitro dev or
  `mt serve`.
- `GET /api/live/events` — `text/event-stream` (`no-cache, no-transform`, `X-Accel-Buffering: no`).
  First frame is the current snapshot (or the ring replay after `Last-Event-ID` / `?since=`), then live
  snapshots; `: heartbeat` every `MT_LIVE_SSE_HEARTBEAT_MS` (15000) keeps Cloudflare-class proxies
  (idle limit ~100 s) from closing the stream. The stream never ends on its own.
- `GET /api/live/poll?since=&wait=&topics=` — long-poll twin: buffered events, else the next event,
  else `{ events: [], since }` after `wait` seconds (default and ceiling `MT_LIVE_POLL_WAIT_MS`, 25000).
  A `since` ahead of the server or behind the ring answers with the current snapshot and the server's
  own cursor; a lower cursor than the client's is how a client learns to resync.
- `?topics=runs` filters both transports (absent = every topic).

Both routes are mounted in `createBackendApp()` (`server/standalone.ts`) and behind the usual serve
bearer token.

## Client

`packages/components/src/lib/transport/`:

- `live.ts` — the `sse -> poll -> offline` state machine: first-byte and idle watchdogs, consecutive
  failure count with backoff, `sessionStorage` sticky tier, periodic SSE upgrade probe running *next
  to* the poll loop (so an upgrade opens no data gap), and one shared `since` cursor for both
  transports. `state()` exposes tier / cursor / failures / last error / next upgrade / last event time
  (`lastEventAt`, client clock, `null` before the first applied event).
- `live-runs.ts` — the app-wide singleton: `subscribeLiveRuns(sink)`, `liveTier()`, `onLiveState(sink)`.
  Views subscribe and arm their own timers only at tier `offline`.

### Manual override (T442 status modal)

`force(tier)` and `retry()` on `LiveTransport`, re-exported as `forceLiveTier(tier)` /
`retryLiveTransport()` — the shell's transport is the only one that may be steered, and only from the
modal. `force` restarts the ladder at `sse`/`poll` and forgets the last error; the automatic downgrade
rules keep applying afterwards, so a forced tier that stays broken falls back on its own. `retry`
re-enters the current tier immediately (from `offline`, `poll`), skipping the backoff timer. Both go
through `enter(tier, true)`, so the epoch bumps and the superseded stream never reports a failure.

`shell/StatusTransportModal.vue` renders that state plus the active run (info, log tail, dead letters via
`fetchInspect`, refetched only when the run's live `rev` changes) and owns the trigger glyphs in
`shell/transport-status.ts` (`● sse live` / `◐ polling` / `○ offline`). Layout contract:
[studio §10.7](../layout/studio.md).

## Tests

- `packages/components/src/lib/transport/*.test.ts` — SSE frame parser, ladder transitions, cursor
  dedupe, server-restart resync, buffered stream (no first byte), upgrade probe success/failure,
  `lastEventAt`, `force` / `retry`.
- `packages/components/src/shell/{StatusBar,StatusTransportModal}.test.ts` — trigger glyphs and aria,
  open/close (Escape, backdrop, ✕, route change), focus trap and restore, scroll-lock cleanup,
  force/retry wiring, Teleport and overflow contract.
- `packages/webui/tests/api/live.test.ts` — both transports against a real backend: initial snapshot,
  push after a run dir appears, heartbeat, shared cursor, topic filter, cursor-out-of-ring resync, 405.
