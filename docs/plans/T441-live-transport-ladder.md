# T441 — webui: live transport ladder ws -> sse -> long-poll

## Keywords

Keywords: webui, sse, long-poll, packages/webui/server/routes/api/runs/[id]/events.ts

## Goal

**REQUIRES USER APPROVAL** (API-change gate): do not implement until the user approves this design.

Live data survives proxies that drop WebSocket upgrades (tunnelstack/Cloudflare under `/mt/`).
The webui has no WS server: only Vite dev HMR uses WS. Today live data = per-view polling
(RunsView 3s/30s, RunDrawer 1s, RunDetailView tick) plus SSE for agent chat and run events
(`runs/[id]/events.ts`, Last-Event-ID replay).

Decision: ladder starts at **sse**. A `ws` tier is deferred (no WS server; add only if cheap later).
Ladder: `sse -> poll -> offline`, with `ws` reserved in the state type.

## Time

Planned: 4h
Estimated: -

## Design

- Client `packages/components/src/lib/transport/`: state `ws|sse|poll|offline`; health probe;
  downgrade after N failures/timeouts with backoff; periodic upgrade retry; sticky per session;
  shared cursor (Last-Event-ID / `since`) so a tier switch loses and duplicates no events.
- Server (`packages/webui`): one multiplexed SSE endpoint plus `GET /api/live/poll?since=&wait=25s`
  long-poll twin on the same event cursor. Heartbeat comment every ~15s (Cloudflare idle limit),
  header `X-Accel-Buffering: no`, no compression on the stream.
- Consumers: replace per-view polling with `subscribe(topic, cb)`; fall back to timers only at tier `offline`.
- Path prefix: relative URLs only, never root-absolute; must work under `/mt/`.
- Exposes tier/state/last error/next upgrade to T442 (status modal).

## Steps

- [ ] Get user approval of this design (API-change gate).
- [ ] Define event cursor + topic envelope shared by SSE and long-poll (core of the server module).
- [ ] Add multiplexed SSE route and `/api/live/poll` with heartbeat and headers.
- [ ] Add client transport state machine with backoff, upgrade retry, sticky tier.
- [ ] Migrate RunsView, RunDrawer, RunDetailView to subscriptions.
- [ ] Tests: unit (state machine, cursor dedupe), failure injection: block upgrade, kill SSE mid-stream, buffering proxy (no heartbeat delivery -> downgrade to poll).
- [ ] Docs: `docs/steering/webui.md`; `docs/SKILL.md` + `pnpm --filter=@mt/cli gen:skill` if endpoints are user-visible; `pnpm build:bin` + `pnpm smoke:bin`.

## Done when

- User approved; behind a proxy that blocks SSE, the UI keeps updating via long-poll with no lost or duplicate events.
- Tests above pass; `pnpm lint` and `pnpm test` green.
<!-- provenance: row=10d72b945000 -->
