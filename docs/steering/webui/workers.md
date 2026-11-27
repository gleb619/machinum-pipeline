# Worker mode (T205)

← [webui.md](../webui.md)

`server/utils/worker-registry.ts` holds online workers in memory plus an atomic
`.mt/workers/<id>.json` record (`name`, `tags`, `lastSeen`, `status`, routed `runs`). A heartbeat older
than 60 s (`MT_WORKER_TTL_MS` override) marks the worker `lost`; its active runs are written to `paused`
(never `failed`) with a `paused` event, so they stay resumable. Listing hydrates from disk after a
server restart.

- `GET /api/workers` — list. `POST /api/workers` `{ name, tags, mtVersion, capabilities }` — register.
- `GET /api/workers/:id/signals` — SSE (`id:`, `event:`, `data:` JSON), `Last-Event-ID` replay from a
  200-signal ring, a `: heartbeat` comment every 25 s (`MT_WORKER_SIGNAL_HEARTBEAT_MS` override), and a
  `?wait=25` JSON long-poll fallback (`{ signals, lastEventId }`).
- `POST /api/workers/:id/heartbeat` — refresh `lastSeen`.
- `POST /api/runs/:id/events` — raw NDJSON batch from a worker child, validated before append into the
  main `.mt/runs/<id>/events.jsonl`; the last lifecycle event updates `state.json` (`started` → running,
  `done`/`failed`/`paused` terminal) so the existing SSE, `mt ls runs`, `mt inspect`, webui and TUI read
  the same files. A lost-worker `paused` state is not overwritten by a late `running` event.

`POST /api/runs/start` accepts `worker` (one id) or `tags` (first online worker carrying every tag).
It mints the run id, creates the main-side run record, attaches the run to the worker, then sends the
`run` signal; no local Runner is registered. A missing/offline worker is `409`. All worker routes sit
behind the normal serve bearer token.

The worker pulls the main project with the existing sync client using `scope=project`
(`GET /api/sync/manifest|files`); that scope reads the serve root's T203 source scope and is read-only.
