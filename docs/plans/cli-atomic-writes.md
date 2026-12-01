# T179 — CLI writes (init mt.json/example, pid files) bypass atomicWriteFile

## Keywords

Keywords: packages/cli/src/commands/init.ts, router.ts, serve.ts, atomicWriteFile, pid

## Goal

CLAUDE.md hard rule: "File writes are atomic (temp-then-rename)". Four CLI writes still use plain `fs.writeFile`: `packages/cli/src/commands/init.ts` (`mt.json` l.~58 and `pipelines/example.ts` l.~77, via the dynamically imported `fsWriteFile`; with `--force` they overwrite the user's existing file in place, so a crash/ENOSPC mid-write leaves a truncated `mt.json` that makes every later command fail with "Invalid mt.json"), and the pid files in `router.ts:91` and `serve.ts:56` (a torn/empty pid read by `--stop`/status parses as `NaN`/0). `atomicWriteFile` is already exported from `@mt/core` (`packages/core/src/index.ts:2`) and `Store.write` wraps it. End state: all four go through `atomicWriteFile` (parent dir created first); nothing else in `packages/cli/src` or `backend/server` writes files non-atomically (verify by grep).

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Failing arch test in `packages/cli/tests/`: no source file under `packages/cli/src` imports/calls `writeFile` from `node:fs/promises` (allowlist: none) — fails listing init.ts, router.ts, serve.ts
- [ ] init.ts: replace both writes with `atomicWriteFile` (static import from `@mt/core`; `mkdir` stays for the pipelines dir)
- [ ] router.ts / serve.ts: write pid via `atomicWriteFile`
- [ ] Existing init/router/serve tests still pass
- [ ] `pnpm lint && pnpm typecheck`; `pnpm build:bin`

## Done when

- `pnpm --filter=@mt/cli exec vitest run` exits 0 incl. the new arch test
- `pnpm lint && pnpm typecheck` exit 0
<!-- provenance: row=f84ca93ecb46 layout=347ba342e2da -->
