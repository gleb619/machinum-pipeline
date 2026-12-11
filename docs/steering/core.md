# @mt/core

← [Architecture](../guiding/architecture.md)

Path: `packages/core/`

Core is the engine library — it contains all types, the DSL, the URI registry, and the Runner. Nothing in `core/` may import from any other `@mt/*` package.

## Sections

- [public-api](core/public-api.md) — public API surface (`src/index.ts`)
- [domain](core/domain.md) — active-record domain entities, tree aliases, exchange
- [contexts](core/contexts.md) — types, contexts, `loadGlobalContext`, `runToolCli`, sync primitives
- [dsl](core/dsl.md) — `PipelineBuilder`, processes, `defineProcess()`
- [slots](core/slots.md) — slot templates: `applyTemplate`, `?slot=` holes, `mt.json slots` binding
- [wrap](core/wrap.md) — intra-tool wrap stages, runtime annotations, `ToolArg` constructors
- [uri](core/uri.md) — `filter://` filters, `UriRegistry`, HTTP listener registry
- [engine](core/engine.md) — Runner, event bus, metrics, checkpoints, cursors, run lock, store
- [loading](core/loading.md) — pipeline module loading, project filter config
- [integrations](integrations.md) — metrics sink bus + optional exporters (Prometheus, OTel, Sentry, Langfuse)
- [concurrency](core/concurrency.md) — stage gate, dependency rule, replay rules, concurrency, batch subflow
- [retry](core/retry.md) — retry & error policy, caching, vault, secret-ref resolver registry
- [agent](core/agent.md) — agent layer (T391): headless Pi session, vault `agent` entry, `mt_*` tools

Core ships the vault file and the built-in `secrets:` backend only. The optional `vlt:` / `keepass:`
secret backends live in [`@mt/plugins`](plugins.md) and are reachable here solely through
`registerSecretResolver()` — `core/` must never import them.

## Constants

Static module-level values live in [`constants.ts`](structure.md#per-package-constantsts);
`index.ts` pins the original public constant surface. Keep new internal values out of the
public re-export list.
