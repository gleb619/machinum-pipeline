# T604 — fix(cli): mt serve --detach must verify the child before reporting success

## Keywords

Keywords: packages/cli/src/commands/serve.ts, detachServe, spawn, /api/health, .mt/backend/pid, exit code, busy port

## Goal

`detachServe()` spawns the child, writes `.mt/backend/pid` and prints `Backend PID ...`
(`serve.ts:63-72`). It never waits for `spawn`, never checks that the child bound the port, and
exits 0. A busy port, a bad host or a missing module kills the child; the operator still believes
the backend started, then opens a dead URL.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Wait for the child `spawn` event; on `error`, print the message and exit 1.
- [ ] Poll `GET /api/health` (loopback, token-free) for up to 5 s, or stop early when the child exits.
- [ ] On failure or timeout, print the last 40 lines of `.mt/backend/server.log` and exit 1; do not leave a pid file.
- [ ] Write `.mt/backend/pid` only after the health probe passes.
- [ ] Test: occupy the port with `net.createServer`, run `--detach`, assert exit 1 and the error text; then free the port and assert pid + health.
- [ ] Keep foreground `mt serve` behaviour unchanged.

## Done when

- The busy-port test exits 1 and prints the child log tail; no stale pid file remains.
- The success test writes the pid file and answers `/api/health`.
- `pnpm --filter=mt run smoke:bin` exits 0.
<!-- provenance: row=36847514f40d -->
