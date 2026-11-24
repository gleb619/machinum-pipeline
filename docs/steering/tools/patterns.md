# Tools — key patterns, tests, dependencies

> Part of [the tools steering doc](../tools.md).

## Key Patterns

**Tool signature:**

```typescript
export const myTool = defineTool<Input, Output>({
  name: 'my-tool',
  version: '1.0.0',
  description: 'Tool purpose in Markdown.',
  async invoke(env, ctx) {
    // transform env.item
    return { ...env, item: result }
  },
})
```

**Composable tools / overridable parts** (`md-outputs.ts`, core `defineComposableTool`):

```typescript
export const myDoc = defineComposableTool({
  name: 'my-doc', version: '1.0.0', description: '...',
  slots: {
    build: myBuildTool,                                        // pure: variables -> markdown
    emit: mdOutputEmitter({ name: 'my-doc', subdir: 'x', filename: (m) => `c${m.chapterNum}.md` }),
  },
})
// pipeline author: reuse build, replace emit (any Tool or fn); original stays intact
.use(myDoc.with({ emit: mockEmit }))
```

`appendMdOutput(ex, entry)` is the shared non-mutating `mdOutputs` variable append; `mdOutputEmitter` supports `when()` to skip.
New tools that write md should expose `build`/`emit` slots instead of hardcoding both. Tests: `tests/composition.test.ts`.

**One numbered chapter per envelope — no emitter.** Read the book through the `chapter://` source,
which stamps `meta.chapterNum` at read, and let the `md://` directory target name files from it:

```typescript
definePipeline({ id: 'extract-en' })
  .from('@book2')           // mt.json uris: { "book2": "chapter://../../books/book2" }
  .to('@en')                // mt.json uris: { "en": "md://./chapters/en" }
```

Use `mdOutputEmitter` only when the target root must receive extra files beyond the chapter
itself (schema docs, indexes, per-chapter sidecars).

**OpenRouter pool** (`openrouter-pool.ts`):

- Round-robin across `OPENROUTER_API_KEYS` (comma-separated env var)
- 429 → marks key exhausted until TTL
- 402 → removes key permanently
- Pool recreates on TTL expiry

## Tests

Tests live in `packages/tools/tests/`:

- `docker-compose.test.ts` — compose generator: service presets, `include:` block, atomic write
- `languagetool.test.ts` — LanguageTool client (form-urlencoded request, error mapping), health,
  chunker offsets/overlap, issue mapping/dedupe, install tool with a stubbed docker runner
- `languagetool-check.test.ts` — check tool: report shape, global offsets, retry policy (503 retried,
  400 not), batch items, overlap dedupe, atomic `reportPath`
- `chapter-doc.test.ts` — unit tests for doc read/write
- `schema-doc.test.ts` — schema-doc format tests (`readDoc` / `writeDoc` round-trip)
- `schema/prompt-retry.test.ts` — `runPromptWithRetry` loop guard, retries and attempt budget
- `schema/tools.test.ts` — the five extraction tools against a stubbed router, fallbacks included
- `schema/summary-notes.test.ts` — `createNotesSummaryTool` against a stubbed router (mocked LLM): bundled prompts, strict bullet validator, retries, heuristic fallback
- `bundled-prompts.test.ts` — generated prompt module in sync with `prompts/*.md`, loads with the `prompts/` dir absent
- `schema/mock-router.ts` — shared `fetch` stub and chapter fixtures (helper, not a test file)
- `md-formatter.test.ts` — formatter output tests
- `translate-text.test.ts` — translation tests (requires `OPENROUTER_API_KEYS`)
- `translate-slots.test.ts` — composable translateText / titleTranslator / paragraphTranslator (slot swaps, mock translator)
- `llm-config|prompts|context|client|gate.test.ts` — LLM toolkit (mock transport, no network)
- `llm-install.test.ts` — process-level mock install: `mockLlm` provider, `resolveProcessLlm` precedence
  (explicit arg > `MT_LLM_TOOL` real backend > installed mock > default), invoke-time factory fallback
- `llm-sdk-transports.test.ts` — official-SDK adapters (vi.mock'd `openai` / `@anthropic-ai/sdk`): error mapping, retry-after, pool block/disable, lazy load, cache skip
- `llm-context-limits.test.ts` — model context-limit table matching + `MT_CONTEXT_LIMITS` overrides
- `llm-stream.test.ts` — gate `stream: true` delta aggregation, including through `createLlmClient`'s
  decorator chain
- `llm-decorators.test.ts` — streaming through `withTimeout` / `withLlmRetry` / `withCache` (abort, no retry
  after a delta, cache replay) and best-effort cache failures

The schema-doc tests stub `globalThis.fetch`, so they need neither a running router nor
`OPENROUTER_API_KEYS`; `translate-text.test.ts` is skipped unless that env var is set.

## Dependencies

`@mt/tools` depends on `@mt/core` for types and DSL builders. It does **not** depend on `@mt/waypoint` or `@mt/cli`.
