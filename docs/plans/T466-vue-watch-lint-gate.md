# T466 — chore(lint): add no-vue-watch gate with baseline ratchet

## Keywords


Keywords: lint-no-vue-watch, vue-watch-baseline.json, watch, watchEffect, vue-watch-allow, lint-file-size, package.json lint script, packages/components

## Goal

Add `scripts/lint-no-vue-watch.ts` (TS AST over `.vue` + `.ts`), the `// vue-watch-allow:`
pragma, and `scripts/vue-watch-baseline.json` (14 files, 30 calls, 15 imports), wired into
`pnpm lint`. Design: `docs/plans/vue-emit-first-policy.md` §Enforcement.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 1h30m

## Steps

- [ ] `scripts/lint-no-vue-watch.ts` exports `extractScriptBlocks`, `findWatchSites`,
      `diffBaseline`; supports `--json`, `--staged`, `--warn`, `--baseline`,
      `--update-baseline`, `--force`; exit 1 on growth/new file/missing pragma reason.
- [ ] Pragma `// vue-watch-allow: <reason>` on the same or previous line; reason ≥ 8 chars;
      unused pragma warns.
- [ ] `scripts/vue-watch-baseline.json` seeded from the current tree; lowering is allowed,
      raising requires `--force`.
- [ ] `scripts/lint-no-vue-watch.test.ts` covers clean/alias/`watchEffect`/pragma/baseline/SFC
      line mapping/no false positive on `obj.watch()`.
- [ ] Root `package.json`: `lint:vue-watch` script added to the `lint` chain; docs/steering/tech.md
      and AGENTS.md command lists updated.
- [ ] Script stays under the ts size gate (warn 300 / error 600).

## Done when

- `pnpm lint:vue-watch` exits 0 on the current tree and exits 1 when a fixture adds one new
  `watch(`; the script tests run green under `pnpm test`.
- `pnpm lint` runs the gate (visible in the output) and `pnpm ci:local` still passes.
<!-- provenance: row=7f190c7d7809 -->
