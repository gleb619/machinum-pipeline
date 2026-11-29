# Per-package `constants.ts` — single source for static constants

## Keywords

Keywords: packages/core/src/constants.ts, packages/tools/src/constants.ts, packages/cli/src/constants.ts, packages/waypoint/src/constants.ts, packages/router/server/constants.ts, packages/webui/server/constants.ts, packages/mcp/src/constants.ts, packages/plugins/src/constants.ts, packages/tui/src/constants.ts, resolve-constants.ts, LIFECYCLE_TYPES, SAFE_PROJECT_ID, DEFAULT_TIMEOUT_MS, DEFAULT_RETRY, USAGE

## Goal

One `constants.ts` per package as the only home for **static** values:

- module-level immutable literals shared across modules or encoding a default (numbers, strings,
  regexes, `readonly` arrays/sets, default option objects, env fallbacks);
- duplicated literals collapsed to one export (example today: `LIFECYCLE_TYPES` in
  `packages/waypoint/src/emit.ts` and `events.ts`; `SAFE_PROJECT_ID` in
  `packages/core/src/config.ts` and `sync/scope.ts`).

No repo-root `constants.ts`: import layers forbid cross-package imports. Router gets
`packages/router/server/constants.ts` (no `src/`); every other package gets `src/constants.ts`.

**Public API stays byte-identical**: a moved symbol is re-exported from its old module with the
same name and type. No DSL op, tool name or URI scheme changes → no API-change gate. If an export
path must change, stop and file a design for approval first.

**Out of scope** (stays local):

- test fixtures and expected values in `*.test.ts`;
- function-local constants and values computed from runtime input;
- single-use literals used once at the point of use (moving them is churn);
- `USAGE` help blocks (one per command, not shared);
- secret values; only their names/patterns move.

## Inventory (2026-11-20)

`grep -rE '^const [A-Z][A-Z0-9_]+' packages scripts`: **188 files / 421 declarations**
(tests included). Non-test bulk by package: tools 158/56 files, core 32/15, waypoint 26/10,
cli 25/12, router 25/13, webui 8/6, plugins 8/1, mcp 2/1, tui 2/1.

Existing homes: `packages/core/src/constants.ts` (text/token constants only),
`packages/tools/src/resolve-constants.ts` (override resolver, not a value store).

## Time

Planned: 4h
Estimated: 1h24m44s

## Steps

- [ ] Define the policy in `docs/steering/structure.md`: file location, section headers,
      `as const` for literal tuples, `readonly` for arrays, one export = one value, no
      re-exported duplicates between packages. Add a `// constants-allow: <reason>` escape hatch
      for deliberate locals (single-use, structural maps such as `TRANSITIONS`).
- [ ] `packages/core/src/constants.ts` — extend, keep the existing text-split re-exports intact.
      Move/dedupe: `secrets.ts` KDF/AAD/passphrase constants, `event-bus.ts` `HISTORY_LIMIT`,
      `dsl.ts` `DEFAULT_RETRY`/`DEFAULT_ON_ERROR`/batch sets, `uri.ts` prefixes,
      `sync/scope.ts` `CODE_EXTENSIONS`, `config.ts` + `sync/scope.ts` `SAFE_PROJECT_ID`,
      `annotation.ts`/`tool-args.ts` name patterns, `module-loader.ts` patterns.
      Keep `engine/state-machine.ts` `TRANSITIONS` local (structural, allow-comment).
- [ ] `packages/tools/src/constants.ts` — create. Group by section: LLM defaults/timeouts,
      concurrency/retry, chunk sizes, grammar/lexicon sets, filesystem limits. Migrate the 158
      declarations per directory (`core/`, `normalization/`, `modification/`, `verification/`,
      `stubs/`); keep genuinely single-use regexes local with an allow-comment.
      Re-export the public set from `src/index.ts` only if it was public before.
- [ ] `packages/cli/src/constants.ts` — create. Move `DEFAULT_RUN_LIMIT`, `MAX_SLOWEST_STEPS`,
      worker polling/heartbeat defaults, `remote-run` artifact/reconnect delays,
      `run-report` `MAX_BATCH_LINES`, `mask.ts` patterns/sets, `remote.ts` local-input schemes.
      Leave `USAGE` blocks in their command files.
- [ ] `packages/waypoint/src/constants.ts` — create. Move `http-target` timeout/retry/backoff,
      allowed methods/content types, header/query patterns; `http-server` body/buffer limits;
      `batch-scope` views; chapter/file regexes; unify `LIFECYCLE_TYPES` with
      `http-server` `MIRRORED_LIFECYCLE_TYPES`. `EPHEMERAL_SCHEMES` stays local (built from
      `schemeAliases`), with an allow-comment.
- [ ] `packages/router/server/constants.ts`, `packages/webui/server/constants.ts`,
      `packages/mcp/src/constants.ts`, `packages/plugins/src/constants.ts`,
      `packages/tui/src/constants.ts` — create and migrate the remaining literals
      (router port/timeouts/rate-limit windows, webui poll intervals, MCP protocol constants).
- [ ] Enforcement: `scripts/constants-ownership.test.ts` (vitest, wired into `pnpm lint:ownership`)
      scans `packages/*/{src,server}` for module-level `const UPPER` outside `constants.ts`;
      passes on the allow-comment, fails otherwise with file:line. Allowlist starts empty after
      the sweep.
- [ ] Docs: `docs/steering/{structure,core,tools,waypoint,cli,router,webui}.md` — where constants
      live and how to add one. `docs/SKILL.md`: no CLI/DSL/user-visible change expected → no bump
      (state this in the PR body).
- [ ] Gates: `pnpm lint && pnpm typecheck && pnpm test`; `pnpm test:gpu`; `pnpm ci:local`;
      `pnpm build:bin && pnpm smoke:bin` (cli + router touched); `pnpm annotations` unchanged.

## Done when

- [ ] `packages/*/src/constants.ts` (router: `server/constants.ts`) exist and are documented
- [ ] No duplicated static value remains (spot-check: `LIFECYCLE_TYPES`, `SAFE_PROJECT_ID`)
- [ ] `scripts/constants-ownership.test.ts` green; `pnpm lint:ownership` green
- [ ] Public exports unchanged: `pnpm typecheck` green across packages, `pnpm annotations` diff empty
- [ ] `pnpm lint`, `pnpm test`, `pnpm ci:local`, `pnpm test:gpu`, `pnpm build:bin && pnpm smoke:bin` reported green
<!-- provenance: row=8e6224853203 -->
