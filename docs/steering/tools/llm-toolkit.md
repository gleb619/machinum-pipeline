# Tools — constants, counters, LLM toolkit

> Part of [the tools steering doc](../tools.md).

## Constants, counters, LLM toolkit

### `resolve-constants.ts` — tunable constant overrides

`resolveTunedNum(name, fallback, ex?, ctx?)` / `resolveTunedStr(...)` resolve a numeric/string tuning
constant from `@mt/core` per call, first defined wins: per-call `constants` variable
(`{ NAME: value }`, `VAR_CONSTANTS`) > mt.json `settings.constants.<NAME>` (flat key on
`ctx.run.global.settings`) > env `MT_CONST_<NAME>` (`process.env` overlaid by `ctx.run.global.env`) >
the fallback constant. Regex constants stay code-only. Numeric strings are accepted on every layer;
an invalid value throws citing its source (`variable constants.X`, `settings.constants.X`,
`env MT_CONST_X`); an absent (`undefined`/`null`/`''`) value falls through. An explicit tool-factory
option still beats the chain — call sites keep the shape `options.x ?? resolveTunedNum(...)`.
Migrated call sites: `resolveChunkSize` (`DEFAULT_CHUNK_TARGET`), `series-split`
(`SERIES_SPLIT_TARGET_CHARS`, resolved from the splitter context), `translate-text` /
`proofread` outputReserve (`DEFAULT_OUTPUT_RESERVE`), `translate-text` / `summary` chunk concurrency
(`DEFAULT_CHUNK_CONCURRENCY`), `token-splitter` maxTokens (`DEFAULT_MAX_TOKENS`), `stat-proofread`
(`MIN_CYRILLIC_RATIO`, `MAX_UNTRANSLATED_SHARE`), `line-parity-linter` (`MIN_CYRILLIC_RATIO`); the
remaining constants migrate the same way when needed.

### `word-counter.ts`

- `wordCounter` — counts words in an exchange, sets the `wordCount` variable.

### `chapter-indexer.ts`

Assigns ordering indexes to chapters based on filename patterns.

### `token-counter.ts`

Token counting via tiktoken (`cl100k_base`):

- `tokenCounter` — counts tokens of a string envelope item, sets the `tokenCount` variable. Creates/frees the encoder on every call (clean, no shared state).
- `tokenCounterBatch` — for batched envelopes (packages produced by `.subflow('batch://?size=N', pipe)`): one encoder create/free per batch invoke. Adds `tokenCounts` (per item) and `tokenCount` (batch total) variables.
- `tokenCounterBatchCached` — same batch semantics, but reuses one process-wide cached encoder, freed via a `process.on('exit')` hook (one create/free per process). Use for large runs where encoder construction dominates.

## LLM toolkit

Files: `llm-client.ts` (types, adapters, `createLlmClient`), `llm-decorators.ts`, `llm-errors.ts`,
`llm-config.ts`, `llm-prompts.ts`, `llm-context.ts`, `llm-gate.ts`, `llm-translate.ts`,
`llm-sdk-transports.ts`. Plan: [plans/llm-toolkit.md](../plans/llm-toolkit.md).

**Layers:** adapter (`OpenAiCompatClient`: OpenAI/OpenRouter/Ollama/router/custom, `AnthropicClient`; fetch-based behind an
injectable `LlmTransport`, no SDK dep) or the official SDK adapters (`createOpenAiSdkClient`, `createAnthropicSdkClient`
in `llm-sdk-transports.ts`; `openai` / `@anthropic-ai/sdk` loaded lazily via dynamic `import()`, minimal structural local
interfaces, same typed error mapping incl. pool 429-block/402-disable) -> `withTimeout` (per-call timeout + `AbortSignal`) -> `withLlmRetry`
(core `withRetry`; only 429/5xx/network/timeout; policy = `ctx.run.global.defaults.retry`) -> `withCache` (core `Cache`,
stable key, opt-in). Typed errors: `LlmRateLimitError` (with `retryAfterMs`), `LlmAuthError`, `LlmQuotaError` (402), `LlmContextLengthError`,
`LlmServerError`, `LlmNetworkError`, `LlmTimeoutError`, `LlmAbortError`, `LlmParseError`. Secrets are never logged
(`redactLlmConfig`), and `apiKey` is never read from `meta` (checkpointed).

**Layered retries.** The decorator above and the engine's `withRetry` around `tool.invoke` obey the *same*
error contract (`retryable` / `retryAfterMs`, see [core.md](../core/retry.md#retry--error-policy)), so the two layers
do not multiply on a fatal error: a 402 / 401 / oversize prompt / parse error surfaces from the first attempt
at both levels instead of burning `max` backoffs each. A 429 waits the server's `retryAfterMs`, clamped to
`RetryPolicy.maxBackoffMs` (default 60s).

`LlmClient.chatCompletionStream?(req, onDelta?)` optionally aggregates content deltas (final usage included);
the non-streaming `chatCompletion` path is unchanged. Every decorator forwards the method when the adapter has
it: `withTimeout` guards it with the same timeout/abort race, `withLlmRetry` retries only while no delta has
reached `onDelta` (afterwards a retry would duplicate text, so the error surfaces), and `withCache` shares the
buffered call's key — a hit replays the stored content through `onDelta` once. Cache `get`/`set` failures are
swallowed (`onCacheError` warns) because a broken cache must never discard a paid response.

The cache key (v3) covers **model**, **backend** (`provider` + `baseUrl` + `transport`), **mode**
(`responseFormat` + `reasoningEffort`) and generation params (`messages`, `system`, `temperature`,
`maxTokens`). Credentials are deliberately excluded: rotating an API key keeps the cache warm. A reply
therefore never crosses a model or endpoint switch; the effective inputs are logged once per run at
`DEBUG` as `[cache] key=model+backend+mode+params`. Any change to the covered fields bumps the cache
`version`, and old entries become unaddressable (a clean invalidation point).

### LLM config precedence (`resolveLlmConfig`, pure)

First defined wins, per field: **call input** (`item.llm`, `item.model`) > **tool option** (`createLlmGate({ llm })`) >
**`llm` variable** > **mt.json `settings`** (`llm.provider`, `llm.model`, `llm.baseUrl`, `llm.apiKey`, `llm.timeoutMs`, `llm.retry`, `llm.cache`) >
**vault ref** (`llm.use` / `MT_LLM_USE` / `use` on any layer; expands `ctx.run.global.vault`, directly below the layer carrying the ref) >
**provider env** (`MT_OLLAMA_MODEL`, `MT_OLLAMA_URL`) > **preset defaults** (`createLlmGate({ llmDefaults })`) >
**env** > **default**.

Vault refs (`vault://<entry>[/<model>]` | `@vault/<entry>[/<model>]`, see [vault.md](../../guiding/vault.md)): tools only read
`ctx.run.global.vault`, never files. Presets (`ollamaTool`, `openrouterFree`, `openrouterPool`) pin only the provider on
the tool layer (their model/endpoint are `llmDefaults`), so a vault model/endpoint wins; an entry of a different provider
throws naming the ref. `pickLlmTool` pins the picked backend's provider on the gate input next to its ref, so a vault
`llm.use` from `mt.local.json` cannot silently outrank `MT_LLM_TOOL` (a mismatch — e.g. a paid `openrouter` ref while
`MT_LLM_TOOL=ollama` — fails in `prepare`, before any request). Secrets are reported as `vault:<entry>` in `sources` and
never reach meta/logs/errors.

| Field | Env | Default |
|---|---|---|
| provider | `MT_LLM_PROVIDER` | `router` (never inferred from keys) |
| model | `MT_OLLAMA_MODEL` (provider `ollama`), else `MT_LLM_MODEL` | `openai/gpt-4o-mini` (router/openrouter), `gpt-4o-mini`, `llama3.1`, `claude-haiku-4-5` |
| baseUrl | `MT_OLLAMA_URL` (provider `ollama`), else `MT_LLM_BASE_URL`; router: `ctx.routerUrl`, `MT_ROUTER_URL` | provider URL; router `http://localhost:7777` |
| apiKey(s) | `MT_LLM_API_KEY`, `OPENROUTER_API_KEYS` (pool), `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | none |
| timeoutMs | `MT_LLM_TIMEOUT_MS` | 120000 |
| retry | (layers) then `ctx.defaults.retry` | `{max:3, backoffMs:1000, strategy:'exp'}` |
| cache | `MT_LLM_CACHE` | off |
| transport | `MT_LLM_TRANSPORT`, settings `llm.transport` | `sdk` when the provider SDK is resolvable, else `fetch`; `router` and `ollama` always `fetch` (both are keyless, and the OpenAI SDK refuses to construct without a key) |

### Prompt precedence (`resolvePrompt(name, vars, sources, env)`)

**tool option** (`createLlmGate({ prompts: { name: text } })`) > **`prompts[name]` variable** > **settings `prompts.<name>`** >
**env `MT_PROMPT_<NAME>`** (`.`/`-` -> `_`, upper-case) > **registered default**. A value starting with `@` is a file path
(relative to the project root). Templates use `{{var}}`; a missing var throws `PromptVariableError`.
Defaults: `translate.system`, `translate.user`, `summary`, `entities`, `context.summarize`, `json.correction`,
`validation.correction` (`registerPrompt()` adds more).

### Context window (`contextWindow` tool, `fit` slot)

Budget = `min(maxTokens, contextLimit - reserve)`; no budget = no-op. Precedence: **item `context`** > **factory options** >
**`context` variable** > **settings `context.*`** > **env** (`MT_CONTEXT_MAX_TOKENS`, `MT_CONTEXT_LIMIT`, `MT_CONTEXT_RESERVE`,
`MT_CONTEXT_STRATEGIES`). Strategies run in order until the messages fit; system messages and the last user message are
protected by default. Built-ins: `truncateLines`, `truncateTail`, `truncateHead`, `summarize` (LLM, prompt `context.summarize`,
falls back to `dropOldest`), `dropOldest`, `dropMiddle`, `slidingWindow`; custom: pass a `ShrinkStrategy`
(`{ name, apply(messages, budget, helpers) }`) or `registerShrinkStrategy(name, factory)`. Token counting is injectable
(`countTokens`, default `countTextTokens` from `token-counter.ts`). Records `contextWindow` variable
`{before, after, budget, fits, applied[{name,before,after,note?}]}`.

**Oversize last user message** (`lastMessage`, default `off`): strategies protect the final user message from
shrinking, so a single oversize message can exceed the budget. `lastMessage: 'truncate'` keeps head+tail with an
elision marker, `'summarize'` rewrites it via the `context.summarize` prompt (needs an LLM), `'error'` throws a
clear `LlmContextLengthError`; the result is still reported in `contextWindow.applied` variable (`truncateLastMessage` /
`summarizeLastMessage`). The system message is never dropped. Config: settings `context.lastMessage` /
`MT_CONTEXT_LAST_MESSAGE`.

**Model context limits (`autoLimit`, default on):** when the model id is known, the budget is derived from the
maintained `MODEL_CONTEXT_LIMITS` table (major OpenAI/Anthropic/Google/Meta/Mistral/DeepSeek/Qwen families;
prefix/glob match incl. `provider/model` OpenRouter ids) minus `reserve` — no explicit `maxTokens` needed.
Extend/override via mt.json `context.limits` or `MT_CONTEXT_LIMITS` (`{"glob": tokens}` JSON), disable with
`context.autoLimit: false` / `MT_CONTEXT_AUTO_LIMIT=0`.

### Gates and swapping a slot

`createLlmGate(opts)` = `defineComposableTool` with slots `prepare -> fit -> call -> parse -> emit` (state travels as
`GateState` in `itemOf(env)`). `opts.args` declares the gate's Exchange args (`mt tools call <name> --info`); the
declaration survives `.with()`. Reliability: JSON mode (`responseFormat: 'json'`) parses with bounded corrective retries
(`jsonRetries`, default 2), `shrinkOnContextError` re-fits via the `fit` slot and retries on `LlmContextLengthError`,
usage/cost land in `llmUsage` variable. `check(content, input)` validates raw content (throw = reject): bounded
`checkRetries` (default 2) re-ask the model with the rejection reason appended (`validation.correction` template,
overridable; the reason also lands on `GateState.feedback`) — measured feedback e.g. `parityFeedback` steers the
retry (ranobe-tl self-correction, T138). `stream: true` (+ optional `onDelta(delta, input)`) makes the `call` slot use
`chatCompletionStream` when the transport supports it; the aggregated output and envelope shape are identical to
non-streaming.

```typescript
import { chatCompletion, createLlmGate, mockLlmCall } from '@mt/tools'

// swap `call` for a mock (tests/samples), original stays intact
.use(chatCompletion.with({ call: mockLlmCall(['answer 1', (req) => `echo ${req.model}`]) }))

// custom gate: own prompt, context budget, provider; swap only `fit`
const gate = createLlmGate({
  name: 'my-gate',
  llm: { provider: 'openai', model: 'gpt-4o-mini' },
  prompts: { summary: '@prompts/summary.md' },
  context: { maxTokens: 6000, strategies: ['truncateLines', 'summarize', 'dropOldest'] },
  shrinkOnContextError: true,
})
.use(gate.with({ fit: myFitTool }))   // any Tool or fn(env, ctx)
```

Tests: `tests/llm-*.test.ts`. Samples: `samples/sample1-tutorial/pipelines/pipe09-llm-tools.ts` (`.with({ call })` slot
override, offline mock) and `translateTitlesPipeline` / `translateChapterPipeline` (title / paragraph
translators resolving the process-level LLM pick — `defineProcess().install(mockLlm(...))`, no explicit
`translate` wiring).

## Scored candidates (`llm.candidates.<stage>`)

`readCandidates(stage, env, configPath)` (`core/llm-picker.ts`) resolves the per-stage candidate
list for the scored fan-out (`MT_SCORED=1`, see [modification.md](modification.md)) exactly like
`readLlmConfig`: `settings."llm.candidates.<stage>"` in mt.json with its `imports` (`mt.local.json`)
merged in, and the full-JSON env override `MT_CANDIDATES_JSON` (`{"translate": [...]}`) winning over
the file. Entry shape:

```json
{ "tool": "router", "model": "particle-ai/particle-1:free" }
{ "tool": "ollama", "model": "machinum:4b" }
```

Values carry references only — never a key (inline `apiKey`/`apiKeys` are rejected), so the file
stays script-writable. A `router` candidate is keyless: it calls the local proxy at `MT_ROUTER_URL`,
and that proxy holds the upstream keys. Do not put a `use` vault ref on a `router` candidate: a
vault entry of provider `openrouter` and the pinned provider `router` fail the provider-pin check.
An `ollama` candidate reads `MT_OLLAMA_URL` (with `/v1`) and `MT_OLLAMA_MODEL`; set
`MT_LLM_REASONING_EFFORT=none` for a thinking-family model, and check `contentChars > 0` (not just
HTTP 200) because a thinking model can spend the whole budget on `reasoning`. A paid `router` model
id (no `:free` suffix) without `MT_ALLOW_PAID=1` is refused; `ollama` is a local server and exempt.
An absent key is an empty list (nothing changes); a malformed one is a loud error naming the stage and
the array index (`candidates.translate[1]: tool 'x' is not router|ollama`) — a silent skip would
quietly turn scoring back into a single call. `createChapterBodyTranslator` resolves its default
`scoredCandidates` through it, and the sample's `check-llm` prints one probe row per candidate
(tool, model, free-check, reachability, latency, `contentChars` vs `reasoningChars`).
