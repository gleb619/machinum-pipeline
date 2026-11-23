# T354 — Translate body config: resolve knobs in `@mt/tools` (folds T263)

Status: **Approved — Option A**. Scope: `@mt/tools` (translation-stage), `samples/sample2-practical`,
docs. No new package, no DSL op, no URI scheme, no new tool.

Keywords: translation-stage, translate.body, blockLines, concurrency, maxTokens, priorTerms, T263

## Time

Planned: 2h45m
Breakdown: resolver + unit tests 50m · tool wiring 30m · sample + mt.json 20m · T263 defaults/log
20m · docs 30m · gates 15m

## Problem

`samples/sample2-practical/pipelines/translation.ts` (lines 30–52) hand-parses translation knobs:

```ts
function positiveInt(raw, fallback, max) { ... }
const blockLines = translateBlockLines()
const maxTokens = positiveInt(process.env.MT_TRANSLATE_MAX_TOKENS,
  blockLines > 1 ? 8192 : 2048, 8192)
const priorIndex = priorTermsEnabled() ? readGlossaryIndex(...) : undefined
const priorTerms = (chapter) => ...
```

`createChapterBodyTranslator` already accepts `concurrency`, `blockLines`, `maxTokens`,
`priorTerms` — it just refuses to resolve them. Copying the book pipeline copies 23 lines of
parsing, and the tool silently ignores `MT_TRANSLATE_BLOCK_LINES` / `MT_TRANSLATE_CONCURRENCY`
when a caller omits those options.

## Decision (Option A)

Resolution moves into the factory, using the project's existing config-layering convention.
Env is the operator override, so it wins over the project defaults in mt.json (T263: "the
`MT_*` name stays as the override"). The pipeline declares intent only.

Config chain per field, first defined wins:

| layer | `blockLines` | `concurrency` | `maxTokens` | `terms` |
|---|---|---|---|---|
| tool option | `createChapterBodyTranslator({ blockLines })` | `{ concurrency }` | `{ maxTokens }` | `{ terms }` |
| env | `MT_TRANSLATE_BLOCK_LINES` | `MT_TRANSLATE_CONCURRENCY` | `MT_TRANSLATE_MAX_TOKENS` | `MT_TRANSLATE_TERMS` |
| mt.json | `translate.body.blockLines` | `translate.body.concurrency` | `translate.body.maxTokens` | `translate.body.terms` |
| default | `1` | `1` | `blockLines > 1 ? 8192 : 2048` | block: `false`, per-line: `true` |

Non-negotiables:

- Tool default `blockLines: 1` stays. `samples/sample1-tutorial/pipelines/pipe08-translate-mock.ts`
  relies on per-line mode (its mock cannot answer xml block prompts).
- `maxTokens` is capped at `8192` (same as today's `positiveInt(..., 8192)`).
- Invalid settings value throws naming `settings.translate.body.<key>`; an invalid env value keeps
  today's silent fallback (existing helper behaviour, tests depend on it).
- `terms` unset means mode-aware: block mode off, per-line mode on (T263). An explicit value in any
  layer wins.

## T263 folded in (sample defaults)

Measured on `books/book2` with `particle-ai/particle-1:free`:

| config | chapters stage | names |
|---|---|---|
| block 6, concurrency 1 | 1581 s | drift |
| block 6, concurrency 3, glossary pinned | 986 s | clean |
| block 6, concurrency 3, glossary + index, terms off | **649 s** | **0 variants** |

So `samples/sample2-practical/mt.json` gets:

```json
"settings": {
  "llm.tool": "mock",
  "llm.model": "",
  "llm.cache": true,
  "translate.body.blockLines": 6,
  "translate.body.concurrency": 3
}
```

`terms` is not set: the mode-aware default already yields off in block mode. `scripts/run-book.ts`
must not get its own copies (it has none today — verify and keep it that way).

One INFO line per tool instance (not per chapter):

```text
[translate] block=6 conc=3 terms=off
```

## Implementation

### 1. `packages/tools/src/normalization/translation-stage.ts`

- Constants near `DEFAULT_TRANSLATE_MAX_TOKENS`:
  `TRANSLATE_MAX_TOKENS_LINE = 2048`, `TRANSLATE_MAX_TOKENS_BLOCK = 8192`,
  `TRANSLATE_MAX_TOKENS_CAP = 8192`.
- New exported types:

```ts
export interface TranslateBodyOptions {
  blockLines?: number
  concurrency?: number
  maxTokens?: number
  terms?: boolean
}

export interface TranslateBodyConfig {
  blockLines: number
  concurrency: number
  maxTokens: number
  /** `undefined` = caller left it to the mode-aware default. */
  terms?: boolean
}
```

- New exported pure resolver:

```ts
export function resolveTranslateBodyConfig(
  ctx: ToolContext | undefined,
  options: TranslateBodyOptions = {},
): TranslateBodyConfig
```

  Use `readCtx(ctx)` from `../core/llm-config.js` (`settings` + merged env). Settings keys are flat:
  `translate.body.blockLines`, `translate.body.concurrency`, `translate.body.maxTokens`,
  `translate.body.terms`. Settings numbers may be numbers or numeric strings; invalid → throw
  `Invalid settings.translate.body.<key>: expected a positive integer, got ...`.
  Env numbers reuse `translateBlockLines(env)` / `translateConcurrency(env)`; maxTokens env parse:
  positive integer else derived default, then `Math.min(n, TRANSLATE_MAX_TOKENS_CAP)`.
  `terms`: boolean or `"on"`/`"off"`/`1`/`0`/`true`/`false` (trim, case-insensitive); unset →
  `undefined`.

- `ChapterBodyTranslatorOptions`:
  - keep existing `blockLines` / `concurrency` / `maxTokens`;
  - add `terms?: boolean` (overrides the mode-aware default and `MT_TRANSLATE_TERMS`);
  - widen `priorTerms?: boolean | ((chapter: number) => string)`.
- `createChapterBodyTranslator` invoke:

```ts
const cfg = resolveTranslateBodyConfig(ctx, options)
const blockLines = cfg.blockLines
const concurrency = cfg.concurrency
const terms = cfg.terms ?? blockLines > 1 ? false : true
```

  Pass `terms` to `translateTaggedChapter` (replaces today's hard-coded
  `terms: translateTermsEnabled()`).
- Internal lazy provider for `priorTerms: true` (do not export a second public helper):
  `readGlossaryIndex(join(options.chaptersDir, GLOSSARY_INDEX_FILE))` once per tool instance,
  gated by `priorTermsEnabled(env)`; `(chapter) => renderPriorTerms(index, chapter)` when present,
  otherwise `''`. `MT_PRIOR_TERMS=0` still disables. A custom function keeps working unchanged.
- Log once per tool instance, after resolution:
  `ctx.run.logger.info(\`[translate] block=${blockLines} conc=${concurrency} terms=${terms ? 'on' : 'off'}\`)`.
  Use a closure flag so engine retries and later batches do not repeat it.
- Keep `translateBlockLinesWarning()` behaviour unchanged (warn once above 8).

### 2. `packages/tools/src/index.ts`

Export `resolveTranslateBodyConfig`, `TranslateBodyOptions`, `TranslateBodyConfig`, and
`TRANSLATE_MAX_TOKENS_LINE/BLOCK/CAP` next to the existing translation-stage exports.

### 3. `samples/sample2-practical/pipelines/translation.ts`

After the change the whole config block is gone:

```ts
const bodyTranslator = annotate(
  createChapterBodyTranslator({ chaptersDir: CHAPTERS_DIR, priorTerms: true }),
  useCase('UC012', { name: 'Process items in parallel' }),
)
```

Delete: `positiveInt`, `blockLines`, `maxTokens`, `priorIndex`, `priorTerms`, the `node:path`
`join` import and the now-unused imports (`GLOSSARY_INDEX_FILE`, `priorTermsEnabled`,
`readGlossaryIndex`, `renderPriorTerms`, `translateBlockLines`, `translateConcurrency`).
Keep `useCase`, `annotate`, and every other pipe step untouched.

### 4. Docs

- `docs/steering/tools.md` (translation-stage section): document the resolver, the chain table,
  defaults, cap, mode-aware `terms`, and `priorTerms: true`.
- `docs/guiding/samples.md`: replace the body-knob table with "settings first, env override" and
  the measured seconds from T263.
- `docs/SKILL.md`: add the `translate.body.*` config keys where settings keys are listed; bump
  `skill-version` + date and run `pnpm --filter=@mt/cli gen:skill` (needs `pnpm build`) only if the
  generated content changes.
- Do not touch `docs/plans/T263-...md`; the task is closed through T354.

## Tests

- `packages/tools/tests/chapter-stage-tools.test.ts`:
  - resolver unit cases: option > settings > env > default; numeric-string settings; derived
    maxTokens (1 → 2048, 6 → 8192); cap; invalid settings throws; `terms` unset in block mode = off,
    per-line = on; explicit `MT_TRANSLATE_TERMS=on` beats the mode default.
  - tool invoke with a ctx stub: settings `translate.body.blockLines: 3` produces block (xml)
    prompts; `priorTerms: true` injects the header when `glossary-index.json` exists and `''` when
    `MT_PRIOR_TERMS=0`.
  - existing per-line tests must pass untouched (no ctx → blockLines 1).
- `samples/sample2-practical/tests/translate-chapters.test.ts`:
  - no `MT_TRANSLATE_BLOCK_LINES` env: run uses the mt.json value 6 (assert via prompt shape/call
    count or the `[translate] block=6` log line);
  - explicit env 9 still wins and warns once (existing test);
  - `translateBlockLines({}) === 6` unit expectation stays valid (env helper default unchanged).

## Done when

- `pnpm --filter=@mt/tools exec vitest run tests/chapter-stage-tools.test.ts` green.
- `pnpm -C samples/sample2-practical test` green.
- `pnpm typecheck && pnpm lint` green.
- `rg "positiveInt|MT_TRANSLATE_MAX_TOKENS" samples/sample2-practical/pipelines` returns nothing.
- A sample run with an empty `MT_*` shell env logs `[translate] block=6 conc=3 terms=off` once.
- Do not commit; leave changes in the worktree for the coordinator.
