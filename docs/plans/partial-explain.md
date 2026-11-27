# Partial explain (target explain)

Status: implemented (webui route + client), UI wiring in a later wave.
Owner surface: `packages/webui/server/...`, `packages/components/src/lib/explain-api.ts`.

## Goal

Let the Studio explain a pipeline **only up to a chosen step** (the target), instead of always
rendering the whole runnable. This backs the "Explain up to here" action next to
`Run step` / `Replay to here` in the editor and the graph, including the target-explain button
after `graph-action-replay`.

## API contract

```
GET /api/pipelines/explain?declared=<declared>[&pipeline=<id>][&step=<n>]
```

- `declared` — unchanged; must resolve through `mt.json -> pipelines`.
- `step` — optional, 1-based positive integer. Absent → **exact previous response** (full model,
  no `target`).
- `pipeline` — optional pipeline id. Only meaningful with `step`; ignored without it.

Response stays `{ declared, explanation }`. With `step`, `explanation` is the full
`buildExplanation()` model trimmed in the webui layer and gains:

```json
"target": { "pipelineId": "proc-work", "stepIndex": 3 }
```

## Semantics

1. Build the full model with `buildExplanation()` exactly as today (no `@mt/core` API change).
2. Select the target pipeline:
   - `pipeline` given → the `runnable.pipelines[]` entry with that `id` (404 if unknown).
   - otherwise → the **first** top-level pipeline (declaration order) whose `stepCount >= step`.
   - past every pipeline → the **last non-empty** pipeline, step clamped to its `stepCount`.
3. Replace the runnable's pipelines with `[selectedPipeline]`.
4. Keep only `steps` with `index <= step`; set `stepCount = steps.length`.
5. Emit `target = { pipelineId, stepIndex }` with the **effective (clamped)** index.
6. Nested `steps[].nested` pipelines are copied untouched — no recursive trimming.

`runnable.pipelineCount`, `kind`, `id`, `defaults`, `runtime`, `warnings` are left as built.

### Errors

| Case | Status | Body |
|---|---|---|
| `step` not a positive integer (`0`, `-1`, `1.5`, `abc`, repeated) | 400 | `{ "error": "step must be a positive integer" }` |
| repeated `pipeline` param | 400 | `{ "error": "pipeline must be a single id" }` |
| `pipeline` id not in the runnable | 404 | `{ "error": "Unknown pipeline: <id>" }` |

Rendered through the existing `sendJsonError` helper (`DeclaredPipelineError` carries the status).

## Client

```ts
fetchExplanation(declared)                                  // unchanged, full model
fetchExplanation(declared, { stepIndex })                   // ?declared=…&step=…
fetchExplanation(declared, { pipelineName: id, stepIndex })  // + &pipeline=
```

`PipelineExplanation` gains optional `target?: { pipelineId, stepIndex }`. Requests are built with
`URLSearchParams`; the no-target call emits the same URL as before.

## Pure helper

`packages/webui/server/utils/explain-target.ts`

- `parseExplainTarget(stepParam, pipelineParam) -> ExplainTarget | undefined`
- `applyExplainTarget(explanation, target) -> TargetedPipelineExplanation`
- `ExplainTargetError` (carries `statusCode`)

Both exported and unit-tested without h3 / filesystem.

## Non-goals

- CLI unchanged: `mt explain` never takes a target; no `@mt/core` public API change.
- No recursive/nested trimming: a target inside a `fork`/`subflow` child is out of scope.
- No graph trimming: `GET /api/pipelines/graph` is untouched.
- No caching: the route still builds per request with the mtime cache-bust.

## Compatibility

- Without `step` the response is byte-for-byte the previous model (no `target` key).
- `fetchExplanation(declared)` keeps its old signature and URL.
- New params are additive; existing callers and tests are unaffected.
