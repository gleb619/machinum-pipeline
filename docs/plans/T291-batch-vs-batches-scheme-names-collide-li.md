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

- [ ] Measure the drift. Load the live registry from `packages/waypoint/dist/index.js`, then compare
      `registry.getSourceSchemes()`, `registry.getTargetSchemes()` and each source factory's
      `lifestyle` against the `WAYPOINT_SCHEMES` rows and against the WT014 and WT015 rows of
      `docs/steering/waypoint/reference.md`. Record the command and the mismatch table in the
      Result section. State explicitly whether the scheme sets already match.
- [ ] Make the drift guard unconditional. Remove the `it.skipIf(!hasWaypointDist)` skip in
      `packages/webui/tests/api/waypoints.test.ts`. Fail the test with an actionable message when
      `packages/waypoint/dist/index.js` is missing. The merge gate builds the package before the
      test run, so the guard always has a live registry to compare against.
- [ ] Prove the guard fails when it must. Rename `packages/waypoint/dist/index.js` temporarily and
      run the waypoints test. Record the failing output, then restore the file.
- [ ] Give the two served rows distinct scope wording. In
      `packages/webui/server/utils/waypoints.ts`, state that the `batch` row is scope-local and
      valid only inside a batch child. State that the `batches` row is process-global and
      namespace-scoped. Give each row an example in its own form: `batch://group` and
      `batches://default`. Keep the change inside the existing rows.
- [ ] Make the steering tables carry the same distinction. Edit the WT014 and WT015 rows of
      `docs/steering/waypoint/reference.md` in place so each row names its scope. Add one
      cross-reference line to `docs/steering/waypoint/wp-index.md` where both schemes appear.
      Keep `reference.md` below the 300-line error limit of the markdown size gate.
- [ ] Mirror the note in the waypoint sources. `packages/waypoint/src/batch-scope.ts` states that its
      views are scope-local and names `batches://` as the unrelated global buffer.
      `packages/waypoint/src/entity-buffers.ts` keeps its existing note and names `batch://` as the
      unrelated child view.
- [ ] Add the regression test. Assert that the `batch` and `batches` rows differ in description and
      in example. Assert that the `batch` row states its scope-local nature.
- [ ] File the rename proposal instead of renaming. If the measurement shows that no wording removes
      the confusion, add a kanban task with the evidence and the proposed names. Do not rename a
      public URI scheme inside this task.

## Result

<!-- The implementer records the measured drift table, the guard proof, and the test commands. -->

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
