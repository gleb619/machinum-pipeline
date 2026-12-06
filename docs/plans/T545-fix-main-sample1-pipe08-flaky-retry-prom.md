# T545 — fix main: sample1 pipe08 flaky-retry prompt count is 5, not 6

## Keywords

Keywords: pipe08-translate-mock.test.ts, samples/sample1-tutorial, MT_MOCK_FLAKY, mockAnswer, translate-text

## Goal

`samples/sample1-tutorial/tests/pipe08-translate-mock.test.ts` asserts that the flaky-reply run costs
six prompts. The run costs five. Only the assertion is wrong: the mock still returns an empty answer on
the third call, the engine rejects it and retries the line.

Measured 2026-12-06 on `main` (commit `d6f073c2`, with the glossary fix `cc249987`):

```
pnpm -C samples/sample1-tutorial exec vitest run tests/pipe08-translate-mock.test.ts
# FAIL  tests/pipe08-translate-mock.test.ts > pipe08 translate (mock LLM, glossary + summary) > MT_ONLY_CHAPTERS limits the run and a bad reply is retried
# AssertionError: expected [ { …(2) }, { …(2) }, { …(2) }, …(2) ] to have a length of 6 but got 5
```

The prompt log left by that run (`samples/sample1-tutorial/.mt-translate-prompts.jsonl`) holds exactly
five prompts:

1. `Chapter 1: Start` — the title call.
2. `Arin Vale walked into the Iron Keep with Zorg.` — body line 1.
3. `The hall was empty and quiet.` — body line 2, the mock's empty answer (`mockCalls === 3`).
4. `[System: level up!]` — body line 3.
5. `The hall was empty and quiet.` — the retry of body line 2.

The constant was five from `4523ad56` until `2abd8d5d` raised it to six. The implementation still makes
five calls. Do not change the pipeline, the mock or the translator — only the test expectation is wrong.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: 5m

## Steps

- [ ] Set the expected prompt count to five in `samples/sample1-tutorial/tests/pipe08-translate-mock.test.ts`
      and assert the retry explicitly: the failed line's user text appears twice among the recorded prompts.
- [ ] Run `pnpm -C samples/sample1-tutorial exec vitest run tests/pipe08-translate-mock.test.ts` and confirm
      the file reports `Tests 7 passed (7)`.
- [ ] Run the whole sample suite `pnpm -C samples/sample1-tutorial run test` and confirm it is green.

## Done when

- `pnpm -C samples/sample1-tutorial exec vitest run tests/pipe08-translate-mock.test.ts` reports
  `Tests 7 passed (7)` and the file no longer asserts six prompts.
- The retry is asserted, not only counted: the test fails when the mock's empty answer is not retried.
- `pnpm -C samples/sample1-tutorial run test` is green, so the `pnpm test` merge gate passes on `main`.

<!-- provenance: row=673f9d413455 -->
