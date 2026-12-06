# T462 — flaky 5s timeouts under full pnpm test load: webui standalone/sync health, git-inplace

## Keywords

Keywords: standalone.test.ts, sync.test.ts, git-inplace.test.ts, vitest timeout, describe timeout, packages/webui/tests, packages/core/tests/engine

## Goal

Three suites time out at vitest's 5s default under the load of a full `pnpm test` run and pass in
isolation. Every nested suite that declares no `timeout` option runs at that default, whatever the
enclosing suite declares:

- `packages/webui/tests/standalone.test.ts` — `serve auth token (T202)`, `serve bind guard (T202)` and
  `pause/resume of a live run (T084)` declare no timeout. The `until()` helper also gives the server
  at most 5000 ms to mount its routes and answer `/api/health`.
- `packages/webui/tests/api/sync.test.ts` — `describe('sync API (T203)')` declares no timeout.
- `packages/core/tests/engine/git-inplace.test.ts` — `describe('createGitInplaceSource /
  createGitInplaceTarget — dispatch')` declares no timeout.

The wait must grow with the load. Do not touch production code: only the test files change.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Give every `describe` in the three files an explicit `timeout` option of at least `20_000` ms, and
      raise the `until()` default deadline in `standalone.test.ts` from `5000` to `15000` ms.
- [ ] Grep the three files for `describe(` without a `timeout` option and for the remaining `5000`
      deadline; none may be left.
- [ ] Run `pnpm --filter=@mt/webui test` and `pnpm --filter=@mt/core exec vitest run
      tests/engine/git-inplace.test.ts`; both must be green.

## Done when

- No `describe` in the three files lacks a `timeout` option and no 5s deadline is left in them.
- `pnpm --filter=@mt/webui test` passes and `pnpm --filter=@mt/core exec vitest run
  tests/engine/git-inplace.test.ts` passes.
- A full-suite run cannot hit vitest's 5s default in these files, because every suite there declares a
  longer one.

<!-- provenance: row=0e4bce290616 -->
