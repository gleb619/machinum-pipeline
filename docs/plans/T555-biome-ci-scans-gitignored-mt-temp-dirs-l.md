# T555 — biome ci scans gitignored .mt-* temp dirs left by sample tests, so the merge gate fails on worktree debris

## Keywords

Keywords: biome.json files.ignore, .mt-* temp dirs, samples/sample2-practical/tests/helpers.ts:81, scripts/merge-worktree.sh gate, format check

## Goal

Sample tests create `samples/sample2-practical/.mt-<name>-<random>/` fixture copies (`tests/helpers.ts:81`). A killed test leaves one behind. `.gitignore` covers `.mt-*/`, but `biome.json` `files.ignore` lists only `.mt`, so `pnpm exec biome ci .` reports `File content differs from formatting output` on the leftover `mt.json` and blocks every worktree merge until someone deletes the debris. Observed on T543: gate failed twice on `.mt-translate-chapters-AJieim/mt.json`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: 5m

## Steps

- [ ] Add a `.mt-*` glob (`**/.mt-*`) to `biome.json` `files.ignore` next to `.mt`.
- [ ] Verify by hand: create `samples/sample2-practical/.mt-probe-abc/mt.json` with an unformatted body, run `pnpm exec biome ci .`, expect exit 0, then delete the probe.
- [ ] Add a script test under `scripts/` that fails when `biome.json` `files.ignore` loses the `.mt-*` glob.

## Done when

- `pnpm exec biome ci .` exits 0 with a `.mt-probe-abc/mt.json` present under `samples/sample2-practical/`.
- `pnpm --filter=machinum-pipeline exec vitest run scripts/<new>-test.ts` passes.
<!-- provenance: row=264b6240a105 -->
