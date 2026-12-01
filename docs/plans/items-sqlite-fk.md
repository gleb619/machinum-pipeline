# T176 — POST /runs/:id/items SQLite mirror always fails (FK, no runs row)

## Keywords

Keywords: packages/backend/server/routes/api/runs/[id]/items.ts, sqlite.ts, run_events, runs, foreign_keys, UC054

## Goal

`packages/backend/server/utils/sqlite.ts:42-72` creates `runs` and `run_events` (`run_events.run_id REFERENCES runs(id)`, `PRAGMA foreign_keys = ON`). Grep of `packages/backend` for `INSERT`: the only write is `packages/backend/server/routes/api/runs/[id]/items.ts:~52` (`INSERT INTO run_events ...`); nothing ever inserts into `runs`. Every mirror insert therefore fails with `FOREIGN KEY constraint failed` and the bare `catch {}` ("SQLite insert failed, but file write succeeded") swallows it, so UC054 "Mirror runs to SQLite" silently mirrors nothing and the failure is invisible. End state: before the event insert, upsert the run row (`INSERT OR IGNORE INTO runs (id, pipeline_id, state, started_at) VALUES (?,?,?,?)` from `.mt/runs/<id>/state.json`: `pipelineId`, `state`, `startedAt`), and the catch logs `console.warn` with the run id (no payload). Scope: items route only; mirroring Runner lifecycle events is a separate task.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Failing test in `packages/backend/` (items route with an in-memory/temp sqlite via `initSqlite(tmp)`): after POST items for a run dir containing state.json, `SELECT count(*) FROM run_events WHERE run_id=?` is 1 (currently 0)
- [ ] items.ts: read state.json (tolerate missing: use pipeline_id `unknown`), upsert `runs` row, then insert event
- [ ] Replace the silent catch with `console.warn('[sqlite] mirror failed for run <id>: <message>')`
- [ ] Extend `Database` interface in sqlite.ts only if the test needs `prepare().get/all`
- [ ] `pnpm lint && pnpm typecheck`; `pnpm build:bin`

## Done when

- `pnpm --filter=@mt/backend exec vitest run` exits 0 incl. new test
- `pnpm lint && pnpm typecheck` exit 0
<!-- provenance: row=ca17c8c40a1e layout=347ba342e2da -->
