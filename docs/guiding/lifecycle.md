# Lifecycle — from `mt run` to shutdown (and `mt explain`)

> **Scope:** What happens, in order, from process start to process exit — and *where* config eval,
> `.env` loading, vault loading, module import, URI alias/registry lookup, hooks, events and
> checkpoints each fit in.
> **Entry points traced:** `mt run`, `mt resume`, `mt install`, `mt explain` (read-only)
> (`packages/cli/src/commands/`).
> **Related:** [architecture.md](architecture.md) · [steering/core.md](../steering/core.md) ·
> [steering/cli.md](../steering/cli.md) · [vault.md](vault.md)

---

## Sections

- [phases](lifecycle/phases.md) — phase map, bootstrap, initialization, `mt explain`, context prep,
  run state machine
- [events](lifecycle/events.md) — working phase, vault resolution inside a tool, events, finish
- [shutdown](lifecycle/shutdown.md) — shutdown, full timeline of one `mt run`, known sharp edges
