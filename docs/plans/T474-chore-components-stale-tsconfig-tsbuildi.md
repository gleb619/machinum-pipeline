# T474 — chore(components): stale tsconfig.tsbuildinfo breaks concurrent typecheck

## Keywords

Keywords: packages/components/tsconfig.tsbuildinfo, tsconfig.base.json composite, vue-tsc --noEmit, TS6053, scripts/clean-tsbuildinfo.ts, pnpm typecheck, turbo typecheck

## Goal

`tsconfig.base.json` sets `"composite": true`, so every package typecheck writes a build info file next to
its tsconfig — `packages/components/tsconfig.tsbuildinfo` (plus a stray `tsconfig.mine.tsbuildinfo` left
by another agent). The build info remembers every file the last run saw. When a source file is deleted
(merges land constantly in this repo, and several agents work in parallel), the stale build info still
names the missing file and `tsc`/`vue-tsc` fails with

```text
error TS6053: File '.../SomeRemoved.test.ts' is not listed within the file list of project.
```

The failure looks like a type error in the tree but is only a stale cache, and it clears when somebody
deletes the build info by hand.

End state: a typecheck never trips over a build info that names a file that no longer exists.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m52s

## Steps

- [ ] Add `scripts/clean-tsbuildinfo.ts`: walk `packages/*/` and `samples/*/` for `*.tsbuildinfo`, read the
  file as JSON, collect the referenced source paths (`fileNames` in the v1 format, `fileInfos[].name` in
  the v2 format), and delete the build info when any referenced path no longer exists on disk. When the
  JSON cannot be parsed or the format is unknown, delete the build info as well — a cold typecheck is
  always safe. Print one line per removed file.
- [ ] Wire the script into the root `typecheck` script in `package.json`, before `turbo typecheck`:
  `pnpm check:install && tsx scripts/clean-tsbuildinfo.ts && pnpm --filter @mt/core build && tsc -p
  packages/tools/tsconfig.json --noEmit && turbo typecheck && pnpm typecheck:samples`.
- [ ] Add `scripts/clean-tsbuildinfo.test.ts` (root vitest covers `scripts/**/*.test.ts`): write a build
  info file that names one existing and one missing path into a temp directory, run the script against
  that directory, and assert the file is removed; write a build info that names only existing paths and
  assert it survives.
- [ ] Verify: `npx vitest run scripts/clean-tsbuildinfo.test.ts` exits 0, `pnpm typecheck` exits 0, and
  the stray `packages/components/tsconfig.mine.tsbuildinfo` is either removed or explained.

## Done when

- a stale build info naming a deleted file is removed before `turbo typecheck` runs
- `npx vitest run scripts/clean-tsbuildinfo.test.ts` exits 0 and covers both the stale and the fresh case
- `pnpm typecheck` exits 0 with no manual `rm *.tsbuildinfo` step
- `pnpm lint` exits 0
<!-- provenance: row=bce39f2655c9 -->
