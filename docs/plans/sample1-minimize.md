# sample1-tutorial: minimize

Status: **DRAFT — needs user approval** (no code changed yet).

## Goal

Sample1 = tutorial on lorem-ipsum + `books/book1`. Reader sees 11 top dirs + 5 root scripts and
cannot tell what is tutorial and what is scaffolding. Cut to: `pipelines/`, `lib/`, `tests/`,
`input/` (generated), `chapters/` (output), config.

## Findings (who owns what)

| Item | What | Used by | Verdict |
|---|---|---|---|
| `worktrees/` | empty, runtime scratch | pipe11 creates worktree at runtime | drop with pipe11 |
| `out-git/` | only `.gitkeep` | pipe11 only; **no test for pipe11** | drop with pipe11 |
| `pipe11-git-persist.ts` | git tools demo (122 lines) | nothing else; in `mt.json` + docs | move to sample2 / docs example |
| `lint-parity.ts` | standalone EN/RU parity CLI | 1 test (pipe08), `lint:parity` script; sample2 has a copy; `docs/steering/tools/modification.md:188` already points to sample2 | drop; pipe08 test calls `lintLineParity` from `@mt/tools` directly |
| `demo/` + `.demo/` | bash secrets demo (`lib.sh`, `secrets.sh`) | `runner:10`, pipe10 test, pipe10 paths | drop shell; pipe10 keeps pipeline, writes under `chapters/` |
| `tools/markdown-stats-cli.ts` | 5-line `runToolCli` bin (UC011) | `tool-cli.test.ts`, docs `contexts.md`, `uc.md` | keep file, move to root `markdown-stats-cli.ts`; delete dir |
| `jsonl/` | generated lorem records (gitignored `*.jsonl`) | pipes 01/03/04/05/07/14 | merge into `input/` |
| `fixtures/` | generated lorem + book1 **copies** (`gallery/`, `typos/`) | pipe05/08/09, `prepare-input.ts` | merge into `input/`; read `books/book1` directly, no copies |
| `prepare-input.ts` + `lib/fixtures.ts` (272 l) | generator | `pnpm example`, tests | keep generator, point at `input/` |
| `simulate-book1.ts` | HTTP client for pipe02 | `pnpm simulate` | keep (already reads book1) |

## Options

### A — Conservative (recommended)

1. Drop pipe11 + `out-git/` + `worktrees/` (move pipeline to sample2 or `docs/guiding/` snippet).
2. Drop `lint-parity.ts`; pipe08 test imports `lintLineParity`.
3. Drop `demo/` + `.demo/`; pipe10 outputs to `chapters/`; remove `runner:10`.
4. `tools/` → root `markdown-stats-cli.ts`.
5. `jsonl/` + `fixtures/` → single `input/` (generated, gitignored; `.gitkeep` only).
6. Gallery/typos read `books/book1` in place (typos still planted in memory/tmp).

Result: top dirs `chapters input lib pipelines tests waypoints` (6, was 11). Pipes 12 → renumber
not needed (gap at 11 documented) or renumber 12–14 → 11–13 (extra churn: tests, docs, mt.json).

### B — Aggressive

A + drop pipe10 (secrets), pipe13 (slots), pipe14 (error policies) into sample2 / own samples;
sample1 = pipes 01–09 + 12. Lose some tutorial coverage; more doc churn.

### C — Minimal

Only items 2, 3, 4 (zero behavior change, 4 dirs gone). Keeps `jsonl/` + `fixtures/` split.

## Impl split (native subagents, after approval)

1. **coder-1**: drop pipe11/out-git/worktrees; fix `mt.json`, `package.json`, `.gitignore`, `tsconfig.json`,
   `docs/guiding/samples.md`, `docs/steering/waypoint/wp-index.md`, webui `waypoints.ts` refs.
2. **coder-2**: lint-parity + demo removal; pipe08/pipe10 tests; docs refs.
3. **coder-3**: `input/` merge (`lib/fixtures.ts`, pipes, `tests/helpers.ts`, cleanup script); book1 direct read.
4. **qa**: sample1 vitest slice via `pnpm vitest:heavy`, biome, `typecheck:samples`, `pnpm lint:md`, `lint:size`.
5. Docs: README of sample1, `docs/SKILL.md` only if CLI-visible (no).

Order: 1 → 2 → 3 (3 touches the most files; conflicts otherwise). Single branch, one commit per step.

## Risks

- `docs/guiding/uc.md` UC011 link and `contexts.md` example path change with `tools/` move.
- `pnpm cleanup` glob list must track the new `input/`.
- Other agents edit sample1 concurrently (T365, T362 tests) — rebase before merge.
