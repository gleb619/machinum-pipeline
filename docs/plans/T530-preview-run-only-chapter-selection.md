# T530 — Preview run: `--only` chapter selection for a full pipeline review

Status: **Draft — awaiting user approval**. No implementation before approval.
Scope: `packages/core` (chapter selection parser), `packages/cli` (`mt run`, `mt resume`),
`samples/sample2-practical` (`run-book`), docs. No new package, no DSL op, no URI scheme, no new tool.

## Keywords

Keywords: packages/core/src/chapters.ts, packages/cli/src/commands/run.ts, packages/cli/src/commands/resume.ts, samples/sample2-practical/scripts/run-book.ts, MT_ONLY_CHAPTERS, --only, preview, docs/SKILL.md

## Goal

Run a full pipeline on a selected chapter subset from one command. Reuse the same selection on
resume. Freeze the preview result under `runs/<label>/` for review.

## Time

Planned: 3h30m
Breakdown: parser + tests 40m · CLI flag + guard 40m · resume reuse 30m · run-book 30m ·
docs + skill 30m · gates 20m · merge buffer 20m

## Problem

A full sample2 translation run is slow. Feature review only needs a few chapters. Today the
operator must remember an environment variable:

```bash
MT_ONLY_CHAPTERS=1,2,3 pnpm run runner
```

That works, but it is not discoverable, easy to mistype, and easy to lose on resume. A range
such as `1-3` silently runs the full book because `chapterSelection` drops non-numeric entries.

The request is a run-command preview mode: run the full chain, but only for a few chapters.

## Investigation

### Chain order

The default sample2 chain is three commands (`samples/sample2-practical/package.json`):

1. `01-normalization.ts` — stats, split, quality.
2. `03-preparation.ts` — summary, NER, vocabulary, glossary, index, quality, seed, preprocess, fixate.
3. `04-translation.ts` — chunks, titles, assemble.

`02-filtering.ts` is an optional filter demo. It is **not** in `runner` and is not required before
translation. So the accurate answer is: translation needs **01 and 03 first**, then 04. That is
three commands, not three required filter pipes.

### Existing selection mechanism

| Layer | Behavior |
|---|---|
| `chapter://` source | `?only=1,3` wins; else `chapterSelection(ctx.run.global.env)` reads `MT_ONLY_CHAPTERS` |
| Parser | `packages/core/src/chapters.ts` accepts comma-separated positive integers; invalid entries are dropped |
| Phase inputs | `@book2`, `@normalized`, `@prepared-chunks`, `@ru-chapters` are all `chapter://`, so one env narrows every phase |
| Prepared copy | `@prepared-out` (`?prune=true`) removes stale prepared chapters; `chapters/normalized` and `chapters/ru` are not pruned |
| `run-book` | runs all stages, records timings, and freezes artifacts under `runs/<label>/` |

### Why a naive flag is unsafe

1. `--only 1-3` is not a comma list. The parser returns `undefined` and the run silently reads
   the full book. Ranges must be normalized before `MT_ONLY_CHAPTERS` is set.
2. Sample1 `pipe08` calls `onlyChapters()` at module load and reads `process.env`. Setting only
   `globalContext.env` would not reach it. Set the process env before the pipeline import.
3. `mt resume` rebuilds `GlobalContext` from the current environment. A paused narrowed run
   resumed without the variable reads the full corpus and misaligns the source cursor.
4. `--remote` and `--on` do not send a chapter selection. The remote or worker silently runs the
   full book.
5. `run-book` spawns children and then calls `backupRun`; both must see the same selection or
   `meta.json` loses the knob.

## Decision (recommended)

Add a local preview selection in two layers.

### Layer 1 — `mt run --only`

```bash
mt run ./pipelines/04-translation.ts --pipeline translateChunks --only 1-3
mt run ./pipelines/03-preparation.ts --only 1,2,3
```

Semantics:

1. `--only` selects chapter numbers, not pipeline files or process stages.
2. Accept comma lists and inclusive ranges: `1,2,3`, `1-3`, `1-3,5`. Duplicates collapse and the
   result is sorted: `1,2,3,5`.
3. Strict validation. A bad token, descending range, zero, or empty value fails before the run.
4. The CLI normalizes the value and sets `process.env.MT_ONLY_CHAPTERS` before the pipeline import
   and `loadGlobalContext()`.
5. The CLI wins over an existing `MT_ONLY_CHAPTERS`. A hardcoded `?only=` in the pipeline still
   wins inside that source.
6. `--only` with `--remote`, `--on`, or `--tags` fails with a clear error in v1.
7. The CLI restores the previous env value after the run.

### Layer 2 — sample2 `run-book --only`

```bash
pnpm run book -- --label preview --only 1-3
```

`run-book` already runs the full stage chain. Add `--only`:

1. Normalize the value with the same parser.
2. Set `MT_ONLY_CHAPTERS` for every spawned stage.
3. Keep it set for `backupRun`, so `runs/preview/meta.json -> knobs.MT_ONLY_CHAPTERS` records it.
4. Require a label. A preview run overwrites the shared `chapters/` tree, so the label is the
   frozen result the reviewer inspects.

### Resume

`mt resume` must reuse the selection recorded in `runs/<id>/context.json`:

1. Read the persisted `global.env.MT_ONLY_CHAPTERS` before `loadGlobalContext()`.
2. Apply it to the resume process.
3. If the current shell sets a different value, the persisted value wins and the CLI logs a
   warning. A resume must not silently widen.

## UX summary

| Task | Command |
|---|---|
| Full chain, 3 chapters, frozen result | `pnpm run book -- --label preview --only 1-3` |
| One phase, 3 chapters | `mt run ./pipelines/04-translation.ts --only 1-3` |
| Today, without the flag | `MT_ONLY_CHAPTERS=1,2,3 pnpm run runner` |

The flag narrows sources. It does **not** skip normalization or preparation. The full stage set
still runs in order.

## Non-goals (v1)

- No remote or worker propagation. Reject the combination.
- No per-stage or per-file selection. `--stages` already selects stages; `--only` selects chapters.
- No separate output root. `run-book --label` freezes a copy; the working tree stays narrowed.
- No full-book statistics during a preview. Stats, means, glossary counts, and quality ratios are
  computed from the selected chapters only.
- No new DSL op, URI scheme, or tool.

## Correctness caveats

| Caveat | Effect | Mitigation |
|---|---|---|
| Stats are subset stats | Split threshold and `ratioToMean` differ from a full run | Treat preview as a visual review, not a fidelity check |
| Split renumbers | A split chapter can shift later chapter numbers | Use the same selection after normalize; document the shift |
| Book-wide artifacts shrink | Glossary, NER, vocabulary, quality describe the subset | Do not promote preview artifacts to a release |
| Stale files remain | `chapters/normalized` and `chapters/ru` keep old files | Compare only the selected chapter numbers; `@prepared` prunes |
| Cursor depends on selection | Changing selection on resume is unsafe | Resume reuses the persisted selection |

## Implementation plan

### 1. Shared parser (`packages/core/src/chapters.ts`)

Add `parseChapterSelection(text, { strict }): Set<number> | undefined`:

- Parse comma-separated entries and `N-M` ranges.
- Keep only positive integers; expand ranges inclusively.
- Collapse duplicates and return the set.
- `strict: true` throws with the offending value.
- `chapterSelection(env)` keeps lenient behavior and delegates to the new parser.
- Extend `?only=` in `packages/waypoint/src/chapter-input.ts` to use the same parser.

This is a public API addition, so this design is the approval gate.

### 2. CLI (`packages/cli/src/commands/run.ts`)

- Add `only?: string` to `RunCommandOptions`.
- Parse `--only <spec>` and `--only=<spec>`.
- Reject the option with remote or worker routing before any network or spawn.
- Validate, canonicalize, set `process.env.MT_ONLY_CHAPTERS`, restore in `finally`.
- Log one INFO line: `chapter selection: 1,2,3 (--only)`.
- Update the usage text.

### 3. Resume (`packages/cli/src/commands/resume.ts`)

- Read `runs/<id>/context.json` before `loadGlobalContext()`.
- Restore `global.env.MT_ONLY_CHAPTERS` into the process env.
- Warn on a conflicting shell value.

### 4. Sample (`samples/sample2-practical/scripts/run-book.ts`)

- Add `only?: string` to `RunBookOptions` and `CliArgs`.
- Validate and canonicalize before stage 1.
- Apply the env around the stage loop and the backup.
- Record it in `runs/<label>/meta.json` through the existing `backupRun` knob reader.

### 5. Docs

- `mt run` help and `packages/cli/src/index.ts` usage.
- `docs/SKILL.md`, then `pnpm --filter=@mt/cli gen:skill`.
- `docs/steering/cli.md`.
- `docs/guiding/samples.md`.
- `samples/sample2-practical/README.md`.

## Tests

| # | File | Scenario | Expected |
|---|---|---|---|
| 1 | `packages/core/tests/chapters.test.ts` | `1,3-5,5`; `5-5`; `1,,2` | Sets `{1,3,4,5}`, `{5}`, `{1,2}` |
| 2 | same | `0`, `-1`, `3.5`, `x`, `4-2`, empty | Strict throws; lenient returns `undefined` |
| 3 | `packages/cli/tests/commands/run.test.ts` | `--only 1-3,5`, `--only=1-3`, missing value | Canonical value; missing or bad value throws |
| 4 | same | Shell `MT_ONLY_CHAPTERS=9` plus `--only 1-2` | Runner env is `1,2`; without the flag it is `9` |
| 5 | same | `defineProcess` child with `envDefaults` `9` | Every child sees `1,2`; `envDefaults` cannot override |
| 6 | same | Pipeline source with `?only=4` plus `--only 1` | Chapter 4 only; URI wins |
| 7 | same | `--remote` or `--on` with `--only` | Throws before network or spawn |
| 8 | `packages/cli/tests/commands/resume.test.ts` | Persisted `1,2`, shell `9` | Resume uses `1,2`; logs a warning |
| 9 | `samples/sample2-practical/tests/run-book.test.ts` | `runBook({ only: '1-2' })` with injected stage runner | Every stage env is `1,2`; meta knob is `1,2` |
| 10 | `samples/sample2-practical/tests/translate-chapters.test.ts` | Normalize, then translate with `--only 1-2` | Only chapters 1 and 2 exist; parity passes |

Smallest verification commands:

```bash
scripts/heavy-run.sh pnpm --filter=@mt/core exec vitest run tests/chapters.test.ts
scripts/heavy-run.sh pnpm --filter=@mt/cli exec vitest run tests/commands/run.test.ts
scripts/heavy-run.sh pnpm --filter=@mt/cli exec vitest run tests/commands/resume.test.ts
scripts/heavy-run.sh pnpm -C samples/sample2-practical exec vitest run tests/run-book.test.ts
scripts/heavy-run.sh pnpm -C samples/sample2-practical exec vitest run tests/translate-chapters.test.ts
```

## Steps

- [ ] Extend `parseChapterSelection` and cover ranges, duplicates, and invalid input.
- [ ] Add `mt run --only`, strict validation, env injection, and remote/worker guards.
- [ ] Reuse `context.json` selection on `mt resume`.
- [ ] Add `run-book --only` and record it in `runs/<label>/meta.json`.
- [ ] Update help, `docs/SKILL.md`, steering, and sample docs.
- [ ] Run the focused tests, lint, typecheck, and sample IT.

## Done when

- `mt run ./pipelines/04-translation.ts --only 1-3` narrows every `chapter://` source.
- `pnpm run book -- --label preview --only 1-3` writes `runs/preview/` and records `MT_ONLY_CHAPTERS`.
- A paused narrowed run resumed without the flag stays narrowed.
- `--remote` and `--on` reject `--only` with a clear message.
- Parser, CLI, resume, and sample tests pass; lint and typecheck pass; docs and skill are current.

## Approval

Reply with one of:

1. **Approve v1 as written** — local `mt run --only`, `run-book --only`, resume reuse.
2. **Approve without ranges** — accept only `--only 1,2,3`, defer `N-M`.
3. **Approve CLI only** — skip the `run-book` layer.

<!-- provenance: row=8abe21d446f0 -->
