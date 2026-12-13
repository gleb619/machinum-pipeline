# T483 — smoke:bin step 16 (mt mcp stdio) flaky EPIPE

Status: **Planned**. New internal module in `@mt/mcp` + a smoke script fix; no public API change.

## Keywords

Keywords: smoke-bin.sh,mt mcp stdio,EPIPE,broken pipe,writeResponse,packages/mcp/src/server.ts,packages/mt/scripts/smoke-bin.sh,packages/mcp/tests

## Goal

Step 16/17 of the binary smoke test fails at random with a broken pipe. The step must be deterministic,
and the MCP server must not crash when its stdout pipe closes.

## Verified facts

- `packages/mt/scripts/smoke-bin.sh:346` is the step:
  `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | run mcp | grep -q '"mt-mcp"'`
- The pipeline has two early-closing ends. `grep -q` exits at the first match and closes the read end of
  the server's stdout pipe, so the server's write can hit EPIPE. The script runs with `set -euo pipefail`,
  so any exit code in the chain fails the whole smoke run.
- `packages/mcp/src/server.ts:36` writes the response with `process.stdout.write(...)` and no error
  handling. An EPIPE on stdout has no listener, so it surfaces as an uncaught error.
- The row records one failure: `pnpm smoke:bin` failed at 16/17 with `EPIPE` on write fd 12 under
  Bun v1.3.14.
- `@mt/mcp` publishes two entry points (`"."` → `dist/handlers.js`, `"./server"` → `dist/server.js`).
  A new module under `packages/mcp/src/` that neither entry point re-exports is internal and needs no
  API-change approval.

## Steps

- [ ] Add `packages/mcp/src/broken-pipe.ts` with two internal helpers: `isBrokenPipe(error)` and
  `writeJsonLine(target, payload)`. `writeJsonLine` writes one JSON line, returns `false` when the
  write failed with EPIPE, and rethrows any other error. It must handle both failure shapes: a
  synchronous throw from `write` and an asynchronous `'error'` event on the stream.
- [ ] Use `writeJsonLine` in `packages/mcp/src/server.ts` for the response write, and attach an
  `'error'` listener on `process.stdout` that swallows EPIPE. A client that disconnects is not a server
  error: the server must exit quietly.
- [ ] Add `packages/mcp/tests/broken-pipe.test.ts` with unit tests: a target whose `write` throws EPIPE
  returns `false` and does not propagate; a target that emits an `'error'` event with EPIPE returns
  `false`; a target that fails with a different error code propagates it.
- [ ] Rewrite step 16/17 in `packages/mt/scripts/smoke-bin.sh` so it does not depend on a pipe that
  closes early: feed the request from a heredoc and capture stdout to a file under the smoke work dir,
  then grep the file. Keep the assertion on `"mt-mcp"`.
- [ ] Prove the step is stable: run the mcp stdio exchange 20 times in a loop from the built binary and
  assert that every run prints the `"mt-mcp"` payload and exits 0. Record the command and the result in
  the commit message.
- [ ] Run the gates: `pnpm exec biome ci . && pnpm typecheck && pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Retry the smoke step when it fails | A flake that hides behind a retry is still a flake. The early-closing pipe is the cause. |
| Drop the stdout assertion | The step exists to prove the binary answers MCP over stdio. |
| Only patch the smoke script | A server that dies with an unhandled EPIPE when its client disconnects is a real defect; the client closing the pipe is normal. |

## Done when

- `pnpm --filter=@mt/mcp exec vitest run tests/broken-pipe.test.ts` exits 0.
- The 20-run loop from the step above completes with 20 responses and no non-zero exit.
- `pnpm smoke:bin` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 13m27s
<!-- provenance: row=c9fe3b119413 -->
