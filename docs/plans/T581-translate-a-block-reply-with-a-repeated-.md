# T581 — translate: a block reply with a repeated id rejects the whole block and pays 4 fallback calls

## Keywords

Keywords: assertCompleteBlockIdSet, blockReplyEntries, blockCandidates, translation-reply.ts, translation-stage/lines.ts, chapter-stage-block-id-set.test.ts

## Goal

The T579 replays left one failure behind. A chapter-13 block reply carried five entries for four
lines, with the last id repeated:

```xml
<result><id>1</id><translated>…</translated></result>
<result><id>2</id><translated>…</translated></result>
<result><id>3</id><translated>…</related>
<result><id>4</id><translated>Она была напугана и ехала медленно, думая про себя: …</translated></result>
<result><id>4</id><translated>Она была напугана и ехала медленно, и она думала: …</translated></result>
```

`assertCompleteBlockIdSet` threw `duplicate id 4 (5 entries for 4 lines)`. The block stage then
dropped every entry of the reply and re-asked all four lines one by one: `fallbackLines=4`, four
extra calls, and the three good translations thrown away.

The id set check exists to stop a shifted reply: the model merges two source lines into one entry
and renumbers, so its ids no longer point at the truth (the measured chapter-11 reply of the
2026-11 terms run carried ids 1-14 for 15 lines, and id 7 already held source line 8). A repeated
id is not that defect. When the distinct ids of the reply still cover `1..count`, the extra entry
is a second translation of a line the reply already carries, and the shift guard does not need it.

The fix: a repeated id no longer rejects the block. The repeated id's line goes to the per-line
fallback, exactly like a missing line, and the other lines of the block stay.

Scope: the reply check and its tests. The chapter replays and the shared GPU lane belong to the
controller (the loop's REVIEW state): the box is shared, so the agent must not touch the remote
host, the ollama lane, the docker containers or the sample configs.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m
Estimated: 6m32s

## Steps

- [ ] Fix the baseline from the captured reply: `assertCompleteBlockIdSet` throws
  `duplicate id 4 (5 entries for 4 lines)` for the ids `1,2,3,4,4` over four lines, and the block
  stage answers with `fallbackLines=4`. The verbatim reply is in the `## Result` section of
  `docs/plans/T579-translate-the-block-prompt-never-states-.md`, and the debug dump of the failing
  attempt is in `/tmp/t579-replay/attempt4/debug/`.
- [ ] Relax the check: `packages/tools/src/normalization/translation-reply.ts` —
  `assertCompleteBlockIdSet` keeps the out-of-range throw and the missing-id throw, and drops the
  duplicate throw. A reply whose distinct ids cover `1..count` passes, whatever the entry count.
  Update the doc comment to name the reason: the shift guard is the missing id and the out-of-range
  id, `blockCandidates` drops the repeated id's line, and a merged entry still fails the multi-line
  value check.
- [ ] Keep the block stage as it is: `blockCandidates` in
  `packages/tools/src/normalization/translation-stage/lines.ts` already marks a repeated id as
  `undefined`, so that one line goes to the per-line re-ask and the other lines of the block stay.
  Prove it with the test; change the stage only if the test says so.
- [ ] Rewrite the tests in `packages/tools/tests/chapter-stage-block-id-set.test.ts`: the old
  expectation that the ids `1,2,2,3` over three lines throw `duplicate id 2` becomes the new
  contract. Cover the invariant table: the ids `1,2,3,4` pass with no fallback, the ids `1,2,2,3`
  keep lines 1 and 3 and re-ask line 2, the ids `1,2,3,4,4` keep three lines and re-ask line 4,
  the ids `1,2,3` over four lines still reject the block, the ids `1,2,3,5` over four lines still
  reject the block, and the ids `2,3,4` over three lines still reject the block.
- [ ] Gate the branch: `pnpm --filter=@mt/tools exec vitest run tests/chapter-stage-block-id-set.test.ts`
  is green, `pnpm --filter=@mt/tools typecheck` is green, and `pnpm exec biome ci packages/tools` is
  green.

## Stopping number

The block-stage test answers `fallbackLines=1` for the captured reply, not `4`, and the missing-id
and out-of-range replies still reject the whole block. A reply with a repeated id must never cost
more than one extra call.

## Done when

- The reply check and the rewritten tests are on the branch, the `@mt/tools` vitest run is green,
  and the diff touches only the reply check, the block stage if the test says so, and the tests.
- Controller: the chapter-13 replays ran and the fallback count of the runs is in the `## Result`
  section of this plan.
- Controller: the lane is restored, and the sample's `mt.json` and `mt.local.json` are byte-identical
  to their pre-run `sha256sum`.
- Controller: the verdict names the winner: the relaxed check, or a prompt change that stops the
  model from repeating an id.
<!-- provenance: row= -->
<!-- provenance: row=b16bbd031677 -->
