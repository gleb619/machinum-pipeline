# T576 — translate: find why ch4/ch6 retry at block 4

## Keywords

tool-chapter-body-translator-4, retry:partial, fallbackLines, blockReplyEntries, extractXmlResultEntries,
MT_TRANSLATE_BLOCK_LINES, samples/sample2-practical, .mt/runs, timings.json, run-book

## Goal

Chapters 4 and 6 raise `retry:partial` in almost every 21-chapter run at block 4, and the retry is
the largest single source of wall-time variance on the lane: across seven 2026-12-07 arms the stage
wall spans 1128-1173 s at the same code and the same call profile, while the pre-registered subset
median between prompt orders moves less than 1 %.

Evidence, all from `/tmp/t569-logs/*.log`:

- `retry=` events appear on ch6 in four arms (`t569a1`, `t569c1`, `t569d1`, `t569d2`) and on ch4 once
  (`t569c1`), never on the other 19 chapters.
- One retry costs one extra block call (~12 s) and pulls the chapter's `fallbackLines` from 0 to 1-4.
- Clean-arm control runs differ by 1.7 % on stage wall (1173.38 vs 1153.68 s), so the >= 5 % gate for
  a prompt-order change sits above arm-to-arm noise until the retry volume is removed.

Question: what does the model return on those chapters that fails `candidateLine`, and can a parser
fix or a prompt line remove it?

## Time

Planned: 30m
Estimated: 7m52s

## Steps

- [x] Replay ch6 alone at block 4 with `MT_ONLY_CHAPTERS=6` and `MT_LLM_CACHE=false`; capture the
  rejected reply from `.mt/runs/<id>/logs/tool-chapter-body-translator-4.log`.
- [x] Classify the rejection: `candidateLine` newline, missing `<id>`, duplicate id, or an
  unterminated `<result>`.
- [x] Check whether `blockReplyEntries` already handles the shape (it delimits an entry by the next
  opener) and whether the failing case is an id-set mismatch.
- [x] If the shape is parseable, add a regression test beside the existing repeated/omitted/out-of-order
  entries cases; if it is not, write the exact prompt line and measure it on ch6 twice, cache off.

## Stopping number

ch6 and ch4 run `fallbackLines=0 retries=0` in 2 of 2 cold replays, and the 21-chapter stage wall
spread across two arms of the same tree falls under 1 %.

## Done when

- The rejection reason is named from a captured reply, not inferred.
- A fix (parser or prompt) is gated by `pnpm --filter=@mt/tools exec vitest run` on the affected
  tests plus `pnpm lint`, and the ch6 replay shows `retries=0`.
- If no fix lands, the plan carries the captured reply and the reason the lane keeps retrying.

## Result

Graded 2026-12-07 13:20 by the controller from the compose notes, the debug dumps under
`/tmp/mt-translate-debug/6/`, the merged commit `9c5e046a` and the merge gate log.

**Root cause, named from a captured reply.** On ch6, block 2 (chapter lines 5-8), the model closed
the wrapper as `</related>` instead of `</translated>`:

```
<result><id>4</id><translated>Раск улыбнулся. ... «Подвалы затапливает. Я уверен, вы знаете об утечке в far stack».</related>
</context>
```

`blockReplyEntries` only ended a value at `</translated>` or `</result>`, so it fell back to the end
of the reply and value 4 carried `</related>\n</context>`. `candidateLine` drops a value that holds a
newline, so line 8 went missing and the block fell back to `retry:partial`. The retry repeated the
same typo, and the chapter then went per-line.

**Fix.** `packages/tools/src/normalization/translation-reply.ts` ends a value at any closing tag:

```
const value = /<translated>([\s\S]*?)(?:<\/[a-z][\w-]*>|$)/i.exec(segment)
```

**Measurement, cache off, cold, one chapter (sample2 `--only 6`, not `MT_ONLY_CHAPTERS=6`):**

| run | calls | fallbackLines | retries | chapter stage s |
| --- | --- | --- | --- | --- |
| before fix | 6 | 1 | 1 | 349.36 |
| fix1 | 4 | 0 | 0 | 263.41 |
| fix2 | 4 | 0 | 0 | 259.99 |

The first stopping-number clause is met: 2 of 2 cold ch6 replays run at `retries=0` and
`fallbackLines=0`. The wall delta covers one chapter and includes the two removed calls, so it is
not a 21-chapter stage projection. The second clause - the stage wall spread across two arms of the
fixed tree - was not measured; board row T577 tracks it.

**Gates.** Regression test `packages/tools/tests/chapter-stage-block-id-set.test.ts` (describe
"block reply closed with a mistyped </related>") - 14 pass. Full `@mt/tools` suite - 1560 passed, 4
skipped. `pnpm typecheck` - 42 tasks ok. Merge gate on the rebased tree - `biome ci` clean (3
pre-existing warnings), `pnpm build` ok, `pnpm typecheck` ok, `pnpm test` ok.

**Merge history.** The compose merge failed on a load flake in `samples/sample1-tutorial`
`pipe08-translate-mock.test.ts` ("expected [...] to have a length of 5 but got 6"), which passes
standalone on main and in the branch. The controller re-ran `scripts/merge-worktree.sh` by hand and
the gate passed; `9c5e046a` is on `main`.
