# T607 — fix(core): coalesce nested checkpoint persists and reuse nodes on resume

## Keywords

Keywords: packages/core/src/engine/runner/state.ts, completeNested, persistEvery, nested.ts, enterNested, findNode, fork counters, checkpoint growth, resume

## Goal

`completeNested()` schedules a full state + context persist for every envelope or package
(`state.ts:419-423`). A 10k-envelope fork therefore serializes a growing tree 10k times (O(N^2))
and writes 10k state files, bypassing `persist.every=50`.

On resume, batch/group and fork/parent counters reset to 0 (`nested.ts:39,85-90`). `enterNested`
adds a new `fork-0`; `findNode` then returns the old node, so the new node stays `in-progress` and
failed nodes remain after success. State grows on every resume.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Seed batch/group and fork counters from the committed checkpoint, or key nested nodes by deterministic ordinal.
- [ ] On resume, reuse the existing node for an ordinal; prune or mark stale failed children.
- [ ] Coalesce `completeNested()` snapshots: flush at most every N completions and at target boundaries; always flush on pause and fail.
- [ ] Test: fail at `fork-2`, resume; assert exactly one `fork-0/1/2`, no `in-progress` or failed nodes, and a second resume adds 0 nodes.
- [ ] Measure 10k fork envelopes with a store spy: assert <=202 state writes and linear state bytes.

## Done when

- The resume test exits 0 and the node count is stable across two resumes.
- The 10k-envelope measurement reports <=202 writes and linear bytes.
- `scripts/heavy-run.sh pnpm --filter=@mt/core exec vitest run tests/engine` exits 0.
<!-- provenance: row=33325e8b37cb -->
