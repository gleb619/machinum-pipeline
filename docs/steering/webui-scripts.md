# WebUI scripts runner API

Backend for the studio **Scripts** screen: list the served project's `package.json` scripts,
run one, stream its terminal output, and stop it. The screen itself is `components/src/views/
ScriptsView.vue` (list + Run) plus `ScriptsRunView.vue` (polling terminal in a `script:<id>` tab).

## Endpoints

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/scripts` | optional `?projectId=` | `{ scripts: [{ name, command }] }` in declaration order |
| POST | `/api/scripts/run` | `{ name, projectId? }` | `{ id, name, command, startedAt, status }`; `409` if that project+name is already running |
| GET | `/api/scripts/:id` | optional `?since=<seq>` | `{ id, name, command, status, exitCode, startedAt, endedAt?, lines: [{ seq, stream, text, at }], nextSince }` |
| POST | `/api/scripts/:id/stop` | — | the run snapshot with `status: 'stopped'` |

- `GET /api/scripts` never 500s: a missing or unparseable `package.json` yields `{ scripts: [] }`.
- No `projectId` = the serve root (the project the UI shows). An explicit `projectId` resolves
  through `projectRootFor()` to the sync **mirror** root (`.mt/remote/<id>/`), so a mirror without
  its own `package.json` lists nothing — that is intended, not an error.
- `since` returns only lines with `seq > since`; pass `nextSince` back on the next poll.
- Unknown script run id → `404`. Wrong method → `405`. Missing run name → `400`.
- The command is `<pm> run <name>`; the package manager comes from the lockfile
  (`pnpm-lock.yaml` → `pnpm`, `yarn.lock` → `yarn`, `package-lock.json` → `npm`, default `pnpm`).
  The child is spawned with `shell: false`, cwd = project root.

## Registry lifetime

State lives in `packages/webui/server/utils/script-run-registry.ts`, in memory only. A server
restart loses every run and its buffered output; there is no persistence or resume. Ids look
like `s<base36 timestamp><random 4>`.

Output is a capped ring buffer of **5000 lines per run**, keeping the tail; `seq` keeps
increasing even after old lines fall out. `stop` sends SIGTERM and SIGKILL after ~5 s.

## Security

The endpoint runs arbitrary `package.json` scripts of the served project, with the dev server's
user and environment. Same trust level as the dev server itself: never expose it beyond the
local/trusted boundary, and keep the `/api/*` bearer guard on.
