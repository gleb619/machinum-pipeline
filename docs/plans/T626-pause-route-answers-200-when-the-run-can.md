# T626 — pause route answers 200 when the run cannot be paused

## Keywords

Keywords: packages/webui/server/routes/api/runs/[id]/pause.ts, pause route, 200 no-op, run state machine, packages/webui/tests/api/runs.test.ts

## Goal

`POST /api/runs/<id>/pause` answers 200 with `state: paused` even when the run already finished. A pause
that changes nothing must not report success: the client cannot distinguish a real pause from a no-op.
Answer 409 with the current state when the run is not running, and keep 200 only for a real transition.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Read `pause.ts` and confirm it writes `paused` without checking the runner state.
- [ ] Guard on the current state: answer 409 with `{ state, error }` when the run is not running; keep 200 for a running run.
- [ ] Add API tests in `packages/webui/tests/api/` that pause a done run (409, state unchanged) and a running run (200, paused).
- [ ] Check the pause caller in `packages/components` and `packages/tui` handles a 409 without a hard error.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/webui exec vitest run tests/api` exits 0 with the new cases.
- `pnpm exec biome ci . && pnpm typecheck` exit 0.
<!-- provenance: row=f10f1d622315 -->
