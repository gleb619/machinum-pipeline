# T544 — clean script must drop *.tsbuildinfo or tsc no-ops and dist stays empty

## Keywords

Keywords: turbo.json, clean, tsbuildinfo, composite, dist, packages/*/package.json, tsc

## Goal

`turbo.json` (T539) made every `build` depend on `clean`. `clean` removes `dist` but leaves
`tsconfig.build.tsbuildinfo`, so `tsc -p tsconfig.build.json` sees an up-to-date composite project,
emits nothing, and leaves `dist` empty. A dependent package then fails to resolve it:

```
@mt/cli:build: src/commands/tools.ts(78,29): error TS2307: Cannot find module '@mt/tools' or its corresponding type declarations.
```

Measured 2026-12-06 in the compose worktree `machinum-pipeline-t228`:

```bash
rm -rf packages/tools/dist && pnpm --filter=@mt/tools build && ls packages/tools/dist/index.d.ts
# ls: cannot access 'packages/tools/dist/index.d.ts': No such file or directory
rm -f packages/tools/tsconfig.build.tsbuildinfo && pnpm --filter=@mt/tools build && ls packages/tools/dist/index.d.ts
# packages/tools/dist/index.d.ts
```

Only a cache miss reproduces it: a cache hit restores `dist/**` from the turbo cache, so `pnpm build`
on a warm checkout stays green and the bug hides until a source file changes.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] In every `packages/*/package.json` that defines a `build` script, make `clean` remove the
      build info too: `rm -rf dist .turbo *.tsbuildinfo`. Same for `packages/mt`, whose build script
      already does `rm -rf dist *.tsbuildinfo` and must stay consistent.
- [ ] Add a regression test that runs `clean` then `build` for one package and asserts the emitted
      declaration file exists (the package that owns `defineStage` is not required — pick a small
      one). The test must fail on the current `clean` and pass after the change.
- [ ] Verify the whole repo: `pnpm build` succeeds, and `pnpm build` succeeds again after
      `pnpm --filter=@mt/tools build` is touched (a cache miss path).

## Done when

- Every package that defines a `build` script has a `clean` that removes `*.tsbuildinfo`.
- `rm -rf packages/tools/dist && pnpm --filter=@mt/tools build` leaves `packages/tools/dist/index.d.ts`
  in place, and `pnpm build` reports no `TS2307` for `@mt/tools`.
- The regression test fails before the change and passes after it.
<!-- provenance: row=dd5b7fc04b93 -->
