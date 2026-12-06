# T551 — backup --label over an existing run drops its timings.json and meta.timings

## Keywords

Keywords: samples/sample2-practical/scripts/backup-run.ts:167, backupRun rm runs/<label>, --force, timings.json meta.timings, tests/backup-run.test.ts

## Goal

`backupRun` (`samples/sample2-practical/scripts/backup-run.ts:167`) deletes `runs/<label>/` before copying, so a second backup under a used label silently drops files the new run does not have (`timings.json`, `meta.timings`). A backup must not destroy an existing one without an explicit `--force`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Add a regression test in `samples/sample2-practical/tests/backup-run.test.ts`: seed `runs/<label>/timings.json`, call `backupRun` with the same label, expect an error that names the label and `--force`, and confirm the seeded file still exists.
- [ ] Refuse an existing label in `backupRun` unless `options.force` is set; keep the current replace behavior under `force`.
- [ ] Add `--force` to the CLI parsing (`parseLabel` path) and pass it through.
- [ ] Document `--force` in the script header comment and in `samples/sample2-practical/README.md` if it lists the backup command.

## Done when

- `pnpm --filter=sample2-practical exec vitest run tests/backup-run.test.ts` passes.
- `pnpm -C samples/sample2-practical run backup -- --label probe` twice in a row: the second exits non-zero with the `--force` message; with `--force` it replaces.
<!-- provenance: row=c1e0ed1bf3a7 -->
