# Objective

Make `mt` start faster. Today every command module is imported eagerly by
`packages/cli/src/index.ts`, so even `mt --version` pays for the whole CLI
(command modules, `@mt/tools`, `@mt/webui`, `@mt/mcp`, plugin registries).

Primary metric: **cpu_ms** — median CPU time (user+sys) of `mt --version`,
printed by `.auto/measure.sh` (lower is better). `wall_ms` is printed too but
is noisy on this shared box; do not optimize against it.

# Hypothesis space (try in this order)

1. Convert the remaining eager `import { xCommand } from './commands/*.js'`
   statements in `packages/cli/src/index.ts` into `await import(...)` inside the
   matching `case` branch (several commands are already lazy — copy that shape).
2. Defer the side-effect registry imports (`@mt/integrations`, `@mt/plugins`,
   `@mt/filters`) so a plain `--version`/`--help` does not load them, while every
   command that needs them still gets them registered *before* it runs
   (an `await import()` at the top of the relevant branch is fine).
3. Remove top-level imports of heavy helpers (`utils/args`, `utils/*`) that are
   only used by one or two commands.
4. Only if 1-3 are exhausted: split an expensive transitive import out of the
   command module that pulls it in (keep that inside `packages/cli/src`).

# Files in scope

- `packages/cli/src/index.ts` (primary)
- other files under `packages/cli/src/` only if a change there is required
  to make a lazy import work.

Do NOT touch: tests, `.auto/`, other packages, `package.json`, lockfiles,
`dist/` by hand.

# Hard constraints

- Behaviour and output must not change: `mt --version` prints exactly `mt 0.1.0`
  and `mt --help` prints the same text as before (same lines).
- Every command must still work: the lazy import path must be correct, and
  registry side effects (`@mt/plugins`, `@mt/filters`, `@mt/integrations`) must
  still be applied before any command that relies on them runs. `mt info`,
  `mt tools list` and `mt run` are covered by checks.
- No `--version` special-casing that skips work other commands would need —
  the win must come from not loading modules that the invoked command does not use.
- Never weaken, delete or edit `.auto/checks.sh` or the tests to make a run pass.

# Definition of done

`.auto/checks.sh` exits 0 AND `cpu_ms` is strictly lower than the current best.
A run that is green but slower is a discard, not a win.

# What's been tried

- #2 KEEP 450.4 ms — lazy `await import()` for every non-server command.
- #3 KEEP 48.3 ms — side-effect registry imports (`@mt/integrations`,
  `@mt/plugins`, `@mt/filters`) loaded only for real commands, not for
  `--version` / `--help` / no args.
- #4 REVERTED by the operator — replacing `realpathSync` in `isEntrypoint()`
  broke invocation through a symlink (`mt` bin shim printed nothing, exit 0).
  `checks.sh` now covers symlink invocation. Do not change `isEntrypoint()`
  semantics; it must keep resolving symlinks.
- cpu_ms is now near the Node floor (~48 ms). Remaining ideas are small: prefer
  simplifications that keep every check green, and use `keep_on_tie` only for a
  change that is strictly simpler at the same score.

