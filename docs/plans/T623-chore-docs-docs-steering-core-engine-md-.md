# T623 — chore(docs): docs/steering/core/engine.md is 313 lines, the md size gate errors at 300

## Keywords

Keywords: docs/steering/core/engine.md, docs/steering/core/loading.md, docs/steering/core/public-api.md, lint-file-size.ts, lint:md, lint:size:md

## Goal

`pnpm lint:size:md` fails on `main`, and `pnpm ci:local` runs that gate. The gate errors above 300
lines, and `docs/steering/core/engine.md` holds 313.

```text
docs/steering/core/engine.md: 313 lines (error, limit 300)
lint:size (md): 2 error(s), 39 warning(s), limits warn>150 error>300
```

The file mixes two topics. The engine runtime (Runner, event bus, metrics, checkpoints, cursors,
run lock, cache, store) fills lines 1 to 294. Module loading and project filter config fill the last
19 lines: `runnable-loader.ts`, `configured-filters.ts`, `module-loader.ts`.

The fix moves those three sections to a new sibling file `docs/steering/core/loading.md`. No text is
lost, and the moved text stays byte-identical.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m
Estimated: 25m

## Steps

- [ ] Measure the defect: `pnpm exec tsx scripts/lint-file-size.ts --kind md` reports
  `docs/steering/core/engine.md: 313 lines (error, limit 300)`.
- [ ] Create `docs/steering/core/loading.md` with the standard header:

  ```markdown
  # Core — loading and project config

  > Part of [the core steering doc](../core.md).

  ## Loading and project config
  ```

- [ ] Move three sections verbatim from `docs/steering/core/engine.md` into the new file:
  `### \`runnable-loader.ts\` — load a pipeline or process module`,
  `### \`configured-filters.ts\` — \`mt.json\` filters`, and
  `### \`module-loader.ts\` — pipeline module imports`. The moved text must stay byte-identical.
- [ ] Update `docs/steering/core/public-api.md`. Three links point at the moved anchors:
  `runnable-loader.ts`, `configured-filters.ts`, `module-loader.ts`. Change the file part of each
  link from `engine.md` to `loading.md`. The anchor slug stays the same because the heading text
  does not change.
- [ ] Add the index line to `docs/steering/core.md`:
  `- [loading](core/loading.md) — pipeline module loading, project filter config`.
- [ ] Verify the gates: `pnpm exec tsx scripts/lint-file-size.ts --kind md` reports zero errors, and
  `pnpm lint:md` exits 0.

## Stopping number

The md size gate reports zero errors, the docs gate is green, and the three moved sections read the
same before and after.

## Done when

- `pnpm exec tsx scripts/lint-file-size.ts --kind md` reports zero errors.
- `pnpm lint:md` exits 0.
- `docs/steering/core/engine.md` holds fewer than 300 lines.
- The change touches only the three docs files plus the new one.
<!-- provenance: row=9d41e03eccec -->
