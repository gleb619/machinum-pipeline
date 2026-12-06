# T560 — pipeline: translateChunks silently no-ops on unchanged state, so the chapters stage cannot be re-run for an A/B

## Keywords

Keywords: translateChunks, samples/sample2-practical pipelines chapters stage, incremental skip, md:// waypoint re-read, checkpoint reuse, MT_FORCE_CHAPTERS escape, A/B rerun

## Goal

A second `mt run --pipeline translateChunks` over an unchanged `chapters/normalized/` prints `Pipeline complete` in 0.25 s and makes zero LLM calls. The operator cannot re-run the chapters stage for an A/B (T558 measurements hit this). The skip must be visible and overridable without a new public CLI flag.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Reproduce on a two-chapter fixture: run `translateChunks` twice and trace which component short-circuits (md:// waypoint re-read, a tool-level unchanged check, or checkpoint reuse). Record the file and line in the plan.
- [ ] Add a sample-local escape (env `MT_FORCE_CHAPTERS=1`, resolved like the existing knobs) so the second run performs calls. Do not add a CLI flag: that is a public API change.
- [ ] Add a regression test with a scripted backend: second run without the escape makes 0 calls; second run with it makes N>0.
- [ ] Document the escape in the sample pipeline comment and README.

## Done when

- The regression test fails before the change and passes after it.
- `MT_FORCE_CHAPTERS=1 pnpm -C samples/sample2-practical run book -- --only 2` shows non-zero chapter calls on the second run.
<!-- provenance: row=b337a760c83c -->
