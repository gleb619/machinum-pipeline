# Running, comparing and exporting samples

> Part of [the samples guide](../samples.md).

## Running a sample

```bash
cd samples/sample1-tutorial
pnpm install
pnpm run example
pnpm run cleanup

cd ../sample2-practical
MT_ALLOW_MOCK=1 pnpm run example
```

`pnpm run info` (both samples) prints the effective `mt.json` with secrets masked, plus `.mt` state
sizes, run statuses and timings.

Generated artefacts (`chapters/`, `runs/`, `reports/`, `out/`) are machine output, so they sit
outside the lint scope.

`sample2-practical` guards what `pnpm run cleanup` deletes: it refuses while a run holds
`.mt/run.lock` (`cleanup: a run is writing this project …; stop it first`), and once an assembled
book (`chapters/book/`), translations (`chapters/ru/`) or `runs/` backups exist it prints the file
count of every target and exits 1 until you add `--force`. `--dry-run` prints that same blast
radius and removes nothing; `--keep-glossary` additionally preserves the human-approved
`chapters/glossary.json`; `--root <dir>` cleans another checkout. `runs/` and
`chapters/names.json` are never targets — the frozen backups are the only evidence of past runs
and the names table is hand-edited — so no flag erases them, and an unknown flag is an error
rather than a silent no-op. `sample1-tutorial` deletes only its own demo output, so its `cleanup`
stays a plain `rm -rf`.

## Comparing two runs

`pnpm run book` runs the whole chain, records wall time per stage in `runs/<label>/timings.json`
after every stage (so a crash keeps the measurements) and freezes the artefacts with
`runs/<label>/meta.json` (config, counts, timings). The phase 01 `quality` pipeline runs as the
`quality-signals` stage, before phase 03's `quality` gate. `pnpm run compare` then builds a
read-only markdown report from two frozen runs.

`pnpm run book -- --only 5` narrows the run to source chapter 5. The `split` stage renumbers the
selected chapters 1..N, so the runner passes those produced ids to every later stage.

```bash
pnpm run book -- --label A
pnpm run book -- --label B
pnpm run compare A B            # writes reports/compare-A-vs-B.md
```

The report holds the git HEADs and timings, the resolved model per stage, a config diff (only
knobs that differ), a per-stage time table with the delta and `ms per chapter`, and a per-chapter
quality table side by side: EN/RU line counts, parity errors, Cyrillic share, RU/EN length ratio,
foreign-script hits and metadata leaks. A Names section compares each run's RU text against
`chapters/names.json`, listing pinned-name hits and drifting variants such as `Надия` for `Надя`.
The verdict names the quality and speed winner; the command exits 1 when either run has a hard
defect (parity error, foreign-script hit or metadata leak). Name variants are a quality signal
only and never change the exit code.

## Preference pairs for training

A run with `MT_SCORED=1` appends one `.mt/scored-candidates.jsonl` line per scored block call
(the prompt plus every candidate reply). `scripts/export-preference-pairs.ts` turns that report
into preference pairs offline — the winning reply as `chosen`, the best-scoring loser as
`rejected` — for the SFT/DPO dataset pipeline:

```bash
cd samples/sample2-practical
MT_SCORED=1 pnpm run runner:chapters
npx tsx scripts/export-preference-pairs.ts \
  --in .mt/scored-candidates.jsonl --out .mt/preference-pairs.jsonl
```

Calls closer than `scoreGap 0.10`, identical replies and repeated `promptHash + chosen` lines are
dropped; the script prints `pairs=… dropped=…` plus per-stage counts. Each line carries
`schema: 1` so a shape change is visible to the consumer instead of silently breaking a training
run.

### Two-candidate experiment

`mt.scored-experiment.json` is a ready two-candidate profile; see [scored-experiment.md](../scored-experiment.md).

## Running manually (packed local deps)

```bash
cd samples/sample2-practical
pnpm -C ../../packages/core pack --pack-destination ./vendor
pnpm -C ../../packages/cli pack --pack-destination ./vendor
pnpm -C ../../packages/tools pack --pack-destination ./vendor
npm install --no-audit --no-fund
MT_ALLOW_MOCK=1 pnpm run runner
```
