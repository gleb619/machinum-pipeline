# T616 — fix main: components contract test misses the T589 loadingAnnotations key

## Keywords

Keywords: contract.test.ts, contract.ts, TEXT, loadingAnnotations, Annotations panel

## Goal

`main` fails `@mt/components#test` after the T589 merge:

```
FAIL  src/lib/contract.test.ts > TEXT > keeps the literal strings from layout.md §6/§10.7
AssertionError: expected { …(31) } to deeply equal { …(30) }
Test Files  1 failed | 105 passed | 1 skipped (133)
```

T589 added `loadingAnnotations: 'Loading annotations...'` to `TEXT` in
`packages/components/src/lib/contract.ts`. The Annotations panel uses that key
(`packages/components/src/views/AnnotationRegistryView.vue`,
`packages/components/src/shell/registry-panels.ts`). The test expectation in
`packages/components/src/lib/contract.test.ts` was not updated, so the test compares 31 keys
against 30 and fails. Every merge gate now fails on `@mt/components#test`.

Add the missing key to the test expectation. Do not change production code and do not touch
`docs/steering/layout.md`; the layout doc has its own row (T592).

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 15m
Estimated: 3m45s

## Steps

- [ ] Add `loadingAnnotations: 'Loading annotations...'` to the `TEXT` expectation in
      `packages/components/src/lib/contract.test.ts`, next to `loadingFilters`.
- [ ] Run `pnpm --filter=@mt/components exec vitest run src/lib/contract.test.ts`. The file passes.
- [ ] Run `pnpm --filter=@mt/components run test`. The whole package passes.
- [ ] Run `pnpm exec biome ci packages/components`. The command exits 0.

## Done when

- `pnpm --filter=@mt/components exec vitest run src/lib/contract.test.ts` exits 0.
- `pnpm --filter=@mt/components run test` exits 0 with no failed test file.
- `pnpm exec biome ci packages/components` exits 0.
<!-- provenance: row=00c549699da4 -->
