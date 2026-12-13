# T552 — the size gate goes red then green on an unchanged tree

Status: **Planned**. Fix in `scripts/lint-file-size.ts`; no public API change.

## Keywords

Keywords: lint-file-size.ts,lint:size,lint:md,file size gate,violations,transient,scripts/lint-gates.ts,scripts/lint-file-size.test.ts,concurrent writer

## Goal

The file-size gate must never report a red that it cannot explain. A file that a concurrent writer
is changing must not fail the gate, and every red must name the file that caused it.

## Verified facts

- The red was recorded on 2026-12-06 at 14:40 in the worktree `machinum-pipeline-t550`: the first
  `pnpm lint` exited red on `failed gate: tsx scripts/lint-file-size.ts --kind md`, while the gate
  alone and an immediate rerun were both green (`8 ok 0 FAILED GREEN`) with no file change between
  the runs.
- `scripts/lint-file-size.ts` already prints every violation as
  `<path>: <lines> lines (<level>, limit <limit>)` (`:207`) and exits 1 when an error-level
  violation exists (`:217`). `scripts/lint-gates.ts` runs each gate with `stdio: 'inherit'`
  (`spawnGate`, `:130`), so that line reaches the console; the runner's own summary only names the
  command (`report`, `:181`). The "name the failing path" part of the row is therefore already
  satisfied — what is missing is a gate that cannot produce an unexplained red.
- The md scan covers `docs/**/*.md` plus the root docs, minus `docs/plans/**`, `docs/kanban.md`,
  `docs/SKILL.md`, `docs/ideas/**`, `docs/features/**`, `docs/superpowers/**` and `*.ignore.md`
  (`:44`). A peer agent writing a steering doc in the same worktree is inside that scan.
- `countLines` reads the whole file (`:133`), and `listFiles` walks the tree with
  `readdirSync` + `statSync` (`:117`). Two failure modes follow from that:
  - a file that a concurrent writer replaces between the two stat calls is counted at one moment
    only; the count can be over the limit while the file is on its way to being shorter;
  - a file that vanishes between `readdirSync` and `statSync` makes `statSync` throw, and the
    uncaught error fails the gate although nothing is over the limit.
- The gate is already covered by `scripts/lint-file-size.test.ts` (boundaries, ignores, the CLI
  exit codes and the violation line). The root `vitest.config.ts` includes `scripts/**/*.test.ts`,
  so `pnpm exec vitest run scripts/lint-file-size.test.ts` runs it.

## Steps

- [ ] Make the scan resilient in `scripts/lint-file-size.ts`: a file that vanishes while the tree
  is walked is skipped instead of crashing the gate, and a file whose size or mtime changes between
  the stat before the read and the stat after it is reported as unstable and skipped: a file that
  moves while it is measured was never measured.
- [ ] Add one re-scan for the error-level verdict: when the first scan found a file over the limit,
  scan again after a short delay. A second scan that is clean means a concurrent writer was
  rewriting that file; the gate then prints
  `transient oversize: <path> (<n> lines) — a concurrent writer changed it, the second scan is clean`
  and exits 0. A second scan that still finds it exits 1 with the usual violation lines.
- [ ] Keep the exit codes as they are: warnings never fail the gate, an error-level violation does.
  The `--json` output gains the transient list so a machine reader sees the same verdict.
- [ ] Extend `scripts/lint-file-size.test.ts`: a file over the limit still exits 1 and names the
  path; a transient oversize (first scan over the limit, second scan clean) exits 0 and prints the
  transient note; a file that vanishes during the walk does not crash the gate.
- [ ] Run the gates: `pnpm exec vitest run scripts/lint-file-size.test.ts`, `pnpm lint:size`,
  `pnpm exec biome ci .`, `pnpm typecheck`, `pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Ignore files whose mtime is younger than N seconds | A brand-new file that really is over the limit would be skipped. The re-scan proves the file is clean instead of assuming it. |
| Print the failing path and stop there | The path is printed already. The row's red stayed unexplained because the gate produced a red with nothing over the limit. |
| Lock the tree while the gate runs | The gate must not block the other agents that write the tree. |

## Done when

- `pnpm exec vitest run scripts/lint-file-size.test.ts` exits 0.
- A tree with a file over the limit exits 1 and prints the path; a tree where the file is being
  rewritten exits 0 with the transient note; a file that vanishes during the scan does not crash
  the gate.
- `pnpm lint:size` exits 0.
- `pnpm exec biome ci .` exits 0.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 35m
Estimated: 9m19s
<!-- provenance: row=b330f6248810 -->
