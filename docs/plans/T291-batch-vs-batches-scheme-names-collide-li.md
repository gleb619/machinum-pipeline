# T291 — batch:// vs batches:// scheme names collide, live waypoint reads as stale

## Keywords

Keywords: packages/waypoint/src/batch-scope.ts, packages/waypoint/src/entity-buffers.ts, packages/webui/server/utils/waypoints.ts, packages/webui/tests/api/waypoints.test.ts, docs/steering/waypoint/reference.md, WT014, WT015, batches://

## Goal

Separate two waypoints that differ by one letter and share the `buffer` category.

`batch://` (WT014) exposes scope-local child views of a batch subflow: `batch://group`,
`batch://members`, `batch://return`. The views read the `RunContext.batchScope` of the nested run.
They hold no global state, no namespace, and no cleanup. Outside a batch child they fail fast.

`batches://<namespace>` (WT015) is a process-global named package buffer. It shares the
`ephemeral://` key space machinery. The namespace defaults to `default`. A target clears the buffer
on open.

A reader who meets `batch://return` next to `batches://` cannot tell the scope apart from the
names. The Waypoints screen makes it worse: the webui serves a hand-written table, and the table
lists `batch` and `batches` as adjacent rows with similar wording.

The staleness defect is separate from the naming. `packages/webui/server/utils/waypoints.ts` holds
the only scheme data the webui reads. The webui process never imports `@mt/waypoint`, because the
import layers forbid it. The single drift guard,
`packages/webui/tests/api/waypoints.test.ts` → `it.skipIf(!hasWaypointDist)`, is skipped whenever
`packages/waypoint/dist/index.js` is absent. A fresh worktree without a build makes the guard skip
silently. The screen then serves rows that no longer match the live registry, and no test fails.

Deliver: distinct scope wording for `batch` and `batches` in the served metadata and in the
steering tables, plus a drift guard that can no longer skip.

Keep both scheme names. Renaming a public URI scheme is an API change. It needs a design under
`docs/plans/` and explicit user approval. This task must not rename `batches://` or `batch://`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 1h

## Steps

- [x] Measure the drift. Load the live registry from `packages/waypoint/dist/index.js`, then compare
      `registry.getSourceSchemes()`, `registry.getTargetSchemes()` and each source factory's
      `lifestyle` against the `WAYPOINT_SCHEMES` rows and against the WT014 and WT015 rows of
      `docs/steering/waypoint/reference.md`. Record the command and the mismatch table in the
      Result section. State explicitly whether the scheme sets already match.
- [x] Make the drift guard unconditional. Remove the `it.skipIf(!hasWaypointDist)` skip in
      `packages/webui/tests/api/waypoints.test.ts`. Fail the test with an actionable message when
      `packages/waypoint/dist/index.js` is missing. The merge gate builds the package before the
      test run, so the guard always has a live registry to compare against.
- [x] Prove the guard fails when it must. Rename `packages/waypoint/dist/index.js` temporarily and
      run the waypoints test. Record the failing output, then restore the file.
- [x] Give the two served rows distinct scope wording. In
      `packages/webui/server/utils/waypoints.ts`, state that the `batch` row is scope-local and
      valid only inside a batch child. State that the `batches` row is process-global and
      namespace-scoped. Give each row an example in its own form: `batch://group` and
      `batches://default`. Keep the change inside the existing rows.
- [x] Make the steering tables carry the same distinction. Edit the WT014 and WT015 rows of
      `docs/steering/waypoint/reference.md` in place so each row names its scope. Add one
      cross-reference line to `docs/steering/waypoint/wp-index.md` where both schemes appear.
      Keep `reference.md` below the 300-line error limit of the markdown size gate.
- [x] Mirror the note in the waypoint sources. `packages/waypoint/src/batch-scope.ts` states that its
      views are scope-local and names `batches://` as the unrelated global buffer.
      `packages/waypoint/src/entity-buffers.ts` keeps its existing note and names `batch://` as the
      unrelated child view.
- [x] Add the regression test. Assert that the `batch` and `batches` rows differ in description and
      in example. Assert that the `batch` row states its scope-local nature.
- [x] File the rename proposal instead of renaming. If the measurement shows that no wording removes
      the confusion, add a kanban task with the evidence and the proposed names. Do not rename a
      public URI scheme inside this task.

## Result

### Drift measurement

Command: `node /home/boris/.at/compose/ce86a4ae/t291/measure.mjs`. The script imports
`packages/waypoint/dist/index.js`, then reads `registry.getSourceSchemes()`,
`registry.getTargetSchemes()` and each source factory's `lifestyle`.

**The scheme sets already match.** Live source schemes (19): `batch`, `batches`, `chapter`,
`chapters`, `chunks`, `ephemeral`, `events`, `git`, `hs`, `http`, `jsonl`, `lines`, `md`, `mem`,
`paragraphs`, `range`, `schema-doc`, `tokens`, `words`. Live target schemes (23): the same set plus
`book`, `console`, `emit`, `https`, `review`, `void`. The union (25) equals the 25 `WAYPOINT_SCHEMES`
rows. Source/target capability and `lifestyle` match for every row. The probe reported factory
errors only for `git://default` and `range://default`; those probe URIs are invalid, and the table
examples (`git://?via=md&branch=main`, `range://1..10`) are valid. The defect is the naming and the
skippable guard, not registry drift.

| Scheme | Live src/tgt | Live lifestyle | Row src/tgt | Row lifestyle | Match |
|---|---|---|---|---|---|
| `batch` | true/true | resumable | true/true | resumable | yes |
| `batches` | true/true | resumable | true/true | resumable | yes |
| all other 23 rows | same as table | same as table | — | — | yes |

The WT014 and WT015 rows of `docs/steering/waypoint/reference.md` list the same IDs, files and
capabilities. They matched the registry after the wording edit.

### Guard proof

Before: `it.skipIf(!hasWaypointDist)` skipped the drift test whenever `packages/waypoint/dist/index.js`
was absent. After: the test is unconditional and throws an actionable error when the dist is
missing. Proof: renamed `packages/waypoint/dist/index.js`, ran the focused test, then restored the
file. Output: `1 failed | 3 passed`, with
`Error: Missing .../packages/waypoint/dist/index.js. The drift guard compares the served rows against the live @mt/waypoint registry; build the package first (pnpm --filter @mt/waypoint build).`

### Commands and results

- `pnpm --filter=@mt/webui exec vitest run tests/api/waypoints.test.ts` -> 4 passed. The drift
  guard runs and does not skip.
- `pnpm --filter=@mt/webui exec vitest run` (full webui suite, `MT_SERVE_TOKEN` and
  `MT_ROUTER_TOKEN` unset) -> 66 files, 414 tests passed.
- `pnpm typecheck` -> `@mt/webui` and `@mt/waypoint` pass. The only failure is a pre-existing
  `sample1-tutorial` `Response` typing error, registered as T620.
- `pnpm lint` -> biome, markdownlint, mermaid, ownership and vue-watch gates pass. The two
  `lint:size` gates fail only on pre-existing files untouched here (`state.ts` 642, `engine.md`
  313, `modification.md` 304), registered as T621.
- Live registry after `import '@mt/waypoint'`: `registry.getSourceSchemes()` contains both `batch`
  and `batches` (see the scheme sets above).

The repo-root `pnpm vitest:heavy packages/webui` collects only `scripts/**/*.test.ts`, so the webui
suite runs through `pnpm test:heavy --filter=@mt/webui` (same 66 files, 414 tests).

### Re-verification

Ran all checks again on the final tree:

- Focused waypoints test -> 4 passed. The drift guard runs and does not skip.
- `pnpm test:heavy --filter=@mt/webui` -> 66 files, 414 tests passed.
- Guard proof repeated: with `dist/index.js` renamed, 1 failed / 3 passed and the actionable
  `Missing .../packages/waypoint/dist/index.js` error. Restored.
- Live registry probe from `packages/waypoint` -> source has `batch` and `batches`; target has
  both; 19 sources, 23 targets, 25 union.
- The earlier full `pnpm test` failure was `@mt/cli` `run.remote.test.ts > turns the first Ctrl+C
  into a remote pause` timing out under suite load. It passes in isolation (4/4) and is unrelated
  to this change.
- `pnpm smoke:bin` (rebuilds the `mt` binary, then 17 binary checks including `mt serve`) -> smoke OK.

### Merge gate environment breakage

The merge gate failed before it reached this change. `pnpm test:heavy` stopped in
`sample1-tutorial` with `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'pathe' imported from
samples/sample1-tutorial/node_modules/vitest/dist/cli.js`.

Cause: the samples' `node_modules` held real-directory copies of packages where pnpm keeps
symlinks. A copied `vitest` carries none of its own dependencies, so its CLI cannot resolve
`pathe`. The same copies broke `typecheck:samples` earlier, registered as T620.

Fix: delete the copies, then reinstall. `pnpm install --offline --force` restores the symlinks.
After the repair `pnpm run test` in `samples/sample1-tutorial` -> 18 files, 76 tests passed,
exit 0. Registered as T622.

### Source notes

`packages/waypoint/src/batch-scope.ts` already stated that its views are scope-local and named
`batches://` as the unrelated process-global buffer. `packages/waypoint/src/entity-buffers.ts`
already named `batch://group|members|return` as the unrelated child view. No source edit was needed.

### Rename proposal

Not filed. The measurement shows no registry drift, and the distinct scope wording removes the
confusion. Both public scheme names stay.

## Done when

- `pnpm vitest:heavy packages/webui` exits 0 and runs the drift guard. The guard must not report
  itself as skipped.
- The waypoints test fails when `packages/waypoint/dist/index.js` is absent. Record the failure
  output.
- `pnpm --filter=@mt/webui exec vitest run tests/api/waypoints.test.ts` exits 0.
- `pnpm lint` exits 0, including the markdown and file-size gates.
- `pnpm typecheck` exits 0.
- The live registry still serves both schemes. Show that `registry.getSourceSchemes()` contains
  `batch` and `batches` after `import '@mt/waypoint'`.
- The Result section records the measured drift table and every command above.
