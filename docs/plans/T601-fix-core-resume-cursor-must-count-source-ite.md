# T601 — fix(core): resume cursor must count source items, not target writes

## Keywords

Keywords: packages/core/src/engine/runner/streams.ts, recordCursor, clampCursorsToCommitted, cursorNode, flatMap, fork, split, resume, source cursor

## Goal

`recordCursor()` advances `cursorNode.cursor` once per target write (`streams.ts:64-65`). A
fan-out step (`.flatMap`, `.fork`, a split subflow) turns one source item into N outputs, so the
persisted cursor counts outputs while `source.resume(n)` skips n source items.

Measured probe: a 3-item source fans out to 3 outputs each; the target fails on write 4. The
persisted cursor is 3. `resume(3)` yields no items; source items 2 and 3 are skipped forever.

`clampCursorsToCommitted()` compares the same two units, so a crash clamp inherits the error.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h
Estimated: 30m

## Steps

- [ ] Tag every envelope with the ordinal of the source item that produced it before the first fan-out step.
- [ ] Advance the cursor only after the last output of an ordinal commits; keep the ordinal map in the checkpoint node.
- [ ] Make `clampCursorsToCommitted()` clamp to whole committed source items, not to output counts.
- [ ] Keep the existing replay contract for sources without `resume()` (replay from 0, drop the stale cursor).
- [ ] Add the 3x3 probe as a deterministic regression test: resume writes `[21,22,23,31,32,33]`.
- [ ] Add a property test: 1,000 random pipelines with flatMap, fork, split and batch, one injected target failure each; assert zero lost source items after resume.

## Done when

- The 3x3 regression test exits 0; the old code fails it.
- The 1,000-run property test reports 0 skipped and 0 duplicated source items.
- `scripts/heavy-run.sh pnpm --filter=@mt/core exec vitest run tests/engine` exits 0, including UC015/UC016 checkpoint tests.
<!-- provenance: row=6003410bfb78 -->
