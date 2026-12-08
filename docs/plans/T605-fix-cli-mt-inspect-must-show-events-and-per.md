# T605 — fix(cli): mt inspect must show events and per-step logs

## Keywords

Keywords: packages/cli/src/commands/inspect.ts, run.log, events.jsonl, logs/<stepId>.log, run detail, docs/SKILL.md, steering/cli.md

## Goal

`mt inspect <runId>` reads `state.json` and the last five lines of `run.log` (`inspect.ts:34-46`).
Engine runs write step detail to `events.jsonl` and `logs/<stepId>.log`. The command therefore
shows five CLI lines and no step activity, although `docs/SKILL.md` and `docs/steering/cli.md`
present inspect as the way to see what a run did and to watch it live.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Read the `events.jsonl` tail (default 20 events) and the tail of each `logs/<stepId>.log`.
- [ ] Add `--events <n>` and `--steps <n>` flags; keep the current summary for old runs that have neither file.
- [ ] Reuse the webui run-inspect reader when it is package-independent; otherwise extract one shared reader without breaking import layers.
- [ ] Print failed steps and their last error line first, so a failure is visible without scrolling.
- [ ] Update `docs/SKILL.md` and `docs/steering/cli.md`; run `pnpm --filter=@mt/cli gen:skill`.
- [ ] Test: an engine-shaped fixture with events and two step logs; and a legacy run with only `run.log`.

## Done when

- `mt inspect` on the sample2 run prints events and per-step tails; `--json` stays valid if supported.
- The legacy-run test still renders the old summary.
- The skill drift test and `pnpm lint:md` exit 0.

## Resume

Work is implemented on branch `feat/t605` (commit `1e83affe`) in worktree
`../machinum-pipeline-t605`. Two merge-gate attempts failed only on the known `@mt/cli` pause flake
(`packages/cli/tests/commands/run.remote.test.ts:195` and `:228`, tracked by rows T358/T366), not
on this change. Resume with `at kanban status T605 Backlog` and
`at compose --task T605 --retry --worktree --merge`; the branch already carries the work, so only
the merge gate re-runs.
<!-- provenance: row=2eb7570d36f1 -->
