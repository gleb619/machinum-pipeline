# T562 — translate: fallback retries cost 13 calls and ~20 % of the chapters stage (ch7/ch18)

## Keywords

fallbackLines, translateBlock, BlockIdSetError, TranslateChapterStats, retryReasons, block retry,
packages/tools/src/normalization/translation-stage/lines.ts,
packages/tools/src/normalization/translation-stage/tool.ts,
packages/tools/tests/chapter-stage-block-id-set.test.ts,
packages/tools/tests/chapter-stage-block-translation.test.ts,
ch7, ch18, MT_TRANSLATE_BLOCK_LINES, MT_FORCE_CHAPTERS, lint:parity

## Goal

Bound the block retry path and log every retry decision with its reason.

The same-session A/B of T558 ran block 4 over 21 chapters. The tool log shows 9 calls and
4 `fallbackLines` on ch7 and on ch18; healthy chapters show 4 and 0. A 16-line chapter at block 4
needs 4 calls. One block reply fails the id-set guard. The code retries the whole block: call 5.
The retry fails the same guard. Four lines then fall back to per-line requests: calls 6 to 9.
The retry re-sends the same prompt and repeats a structural failure. It costs one request and
hides the cause. This plan removes that wasted request and makes every retry visible.

Expected result: ch7 and ch18 log `calls=8 fallbackLines=4`, against the 9 / 4 baseline.
The per-line fallback stays: it is the safe recovery for an untrusted block. Parity must stay green.

The change stays inside the package: no new CLI flag, DSL op, tool, URI scheme, or exported field.
The retry count and its reasons are computed locally in `tool.ts` and written to the log only.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 2h15m
Estimated: 33m45s

## Steps

- [ ] Reproduce the baseline. Run the chapters stage with the T558 flags (`MT_TRANSLATE_BLOCK_LINES=4`, `MT_FORCE_CHAPTERS=1`, same model and host); record ch7 and ch18 at 9 calls / 4 fallbackLines.
- [ ] In `translateBlock`, allow one whole-block retry only for a truncated or empty reply (`LlmError`), an unknown error, or a partial reply; skip it for `BlockIdSetError`. Return each decision to the caller without changing the exported stats type.
- [ ] Log the decisions from `tool.ts`: append `retries=N` to the chapter stats line and emit one `[translate] chapter=N retry=<reason>` line per decision through `ctx.run.logger.info`.
- [ ] Add regression tests: one block call then per-line on an id-set rejection (no whole-block retry), one retry on a truncated reply, and zero retries on healthy blocks.
- [ ] Run the package gates: `pnpm vitest:heavy packages/tools/tests/chapter-stage-*.test.ts`, `pnpm --filter=@mt/tools typecheck`, and `npx biome check` on the touched files.
- [ ] Re-run the same-session A/B. Confirm ch7 and ch18 at 8 calls / 4 fallbackLines with a logged `skip:block-id-set`; run `pnpm run lint:parity` at 21/21. Record the numbers in the task.
- [ ] Update the block-fallback paragraph in `docs/steering/tools/modification.md` with the new retry rule and the log fields.

## Done when

- `pnpm vitest:heavy packages/tools/tests/chapter-stage-block-id-set.test.ts packages/tools/tests/chapter-stage-block-translation.test.ts` passes, and the id-set test asserts one block call and no whole-block retry.
- `pnpm --filter=@mt/tools typecheck` exits 0, and `npx biome check` on the touched files exits 0.
- The A/B log shows `chapter=7 ... calls=8 ... fallbackLines=4 retries=0` and the same for ch18, each with one `retry=skip:block-id-set` line; the baseline remains 9 / 4.
- `pnpm run lint:parity` in `samples/sample2-practical` reports 21/21 OK.
- `git diff` shows no new CLI flag, DSL op, tool, URI scheme, or required stats field.
<!-- provenance: row=1e147fdf3ed7 -->
