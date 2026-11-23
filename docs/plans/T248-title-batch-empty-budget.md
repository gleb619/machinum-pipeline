# T248 — Title batch: reasoning eats the whole token budget, titles come back empty

Status: **Approved**. Scope: `@mt/tools` (`batch-title-translator`), docs. No DSL/URI change.

Keywords: batch-title-translator, maxTokens, reasoning, empty content, translate.title

## Time

Planned: 55m
Breakdown: budget resolver 20m · loud error 15m · tests + docs 20m

## Problem

`createBatchTitleTranslator` sends `maxTokens: options.maxTokens ?? 2048`. A thinking model can
spend the whole budget on reasoning and return `content: ''` with `finishReason: 'stop'`. The tool
then reports `title batch returned 0 line(s) for N`, which hides the real cause and gives no way to
raise the budget except by editing the pipeline.

## Decision

1. Resolve the title budget like the body budget:
   option `maxTokens` > env `MT_TRANSLATE_TITLE_MAX_TOKENS` > settings
   `translate.title.maxTokens` > default `4096`.
2. Fail loudly on empty content before parsing, with a message that names the budget and the
   reasoning knob. Retryable `LlmError` (engine retry still applies).

## Implementation

### `packages/tools/src/modification/batch-title-translator.ts`

- `DEFAULT_TITLE_MAX_TOKENS = 4096`.
- Internal resolver (keep it local; no new exported API unless the existing `readCtx` import makes
  it trivial):
  `maxTokens = options.maxTokens ?? settings['translate.title.maxTokens'] ?? env.MT_TRANSLATE_TITLE_MAX_TOKENS ?? DEFAULT_TITLE_MAX_TOKENS`
  - settings value: positive integer or numeric string, invalid → throw naming
    `settings.translate.title.maxTokens`;
  - env value: parse positive integer, invalid → default (silent, matching other env knobs);
  - reuse `readCtx(ctx)` for settings + merged env.
- After the call, before `parseTranslationReply`:

```ts
if (res.content.trim() === '') {
  throw new LlmError(
    `title batch returned empty content (finishReason: ${res.finishReason ?? 'unknown'}, ` +
      `completionTokens: ${res.completionTokens}) — the model spent the ${maxTokens}-token budget ` +
      `on reasoning; raise settings translate.title.maxTokens / MT_TRANSLATE_TITLE_MAX_TOKENS ` +
      `or lower llm.reasoningEffort`,
    { retryable: true },
  )
}
```

- Keep the existing `finishReason === 'length'` error and its message.

### Docs

- `docs/steering/tools.md` batch-title section: budget chain + empty-content error.
- `docs/guiding/samples.md` / `docs/steering/tech.md` env table: `MT_TRANSLATE_TITLE_MAX_TOKENS`
  (default 4096) if an env table is the current home for `MT_TRANSLATE_*` knobs. Keep it short.

## Tests

- `packages/tools/src/modification/batch-title-translator.test.ts`:
  - empty content + `finishReason: 'stop'` → retryable `LlmError` whose message contains the
    resolved budget and `translate.title.maxTokens`;
  - settings `translate.title.maxTokens: 6000` reaches the call input;
  - env `MT_TRANSLATE_TITLE_MAX_TOKENS=5000` reaches the call input and wins over settings;
  - invalid settings value throws naming the key;
  - existing happy-path/parity tests unchanged (default now 4096).

## Done when

- `pnpm --filter=@mt/tools exec vitest run src/modification/batch-title-translator.test.ts` green.
- `pnpm --filter=@mt/tools test` green.
- `pnpm typecheck && pnpm lint` green.
- Do not commit; leave changes in the worktree for the coordinator.
