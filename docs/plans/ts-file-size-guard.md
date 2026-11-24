# TypeScript file-size guard (warn >300, error >600) + split oversized modules

## Keywords

Keywords: scripts/lint-file-size.ts, package.json, packages/core/src/engine/runner.ts, packages/core/src/dsl.ts, packages/core/src/types/domain.ts, packages/core/src/secrets.ts, packages/tools/src/index.ts, packages/tools/src/core/llm-context.ts, packages/tools/src/normalization/translation-stage.ts, packages/cli/src/commands/explain.ts, packages/cli/src/commands/vault.ts, packages/mcp/src/handlers.ts

## Goal

Add a CI gate for hand-written TypeScript:

| Lines | Result |
| --- | --- |
| `> 300` | **warning** (printed, exit 0) |
| `> 600` | **error** (exit 1) |

Split every error-level file into focused modules while keeping the public surface identical:
moved symbols are re-exported from the original module, so import paths and the `@mt/*` API do not
change. No behaviour change. Any change that *does* move an export path is an API change → design
under `docs/plans/` + user approval first.

### Scope

Include tracked `.ts`/`.tsx` under `packages/**`, `scripts/**`, `samples/**` — source **and**
tests (tests are code here).

Exclude: `node_modules/`, `dist/`, `*.d.ts`, `@generated` files
(`packages/cli/src/generated/skill-content.ts`), generated sample output
(`samples/**/runs/**`, `samples/**/out/**`).

## Inventory (2026-11-20, scoped)

713 files. **Error (`>600`): 26 files**, largest first:

| File | Lines |
| --- | --- |
| `packages/core/src/engine/runner.ts` | 1832 |
| `packages/core/src/dsl.ts` | 1132 |
| `packages/cli/src/commands/explain.ts` | 1126 |
| `packages/tools/src/index.ts` | 1080 |
| `packages/cli/src/commands/vault.ts` | 1076 |
| `packages/core/src/types/domain.ts` | 1055 |
| `packages/core/src/secrets.ts` | 1013 |
| `packages/tools/src/core/llm-context.ts` | 995 |
| `packages/cli/tests/commands/explain.test.ts` | 989 |
| `packages/tools/src/normalization/translation-stage.ts` | 978 |
| `packages/core/tests/engine/git-worktree.test.ts` | 974 |
| `packages/tools/src/modification/browser-translate.ts` | 891 |
| `packages/cli/src/commands/info.ts` | 870 |
| `packages/waypoint/tests/builtins/md.test.ts` | 789 |
| `packages/tools/src/normalization/glossary-extractor.ts` | 760 |
| `samples/sample2-practical/scripts/compare-runs.ts` | 745 |
| `packages/cli/src/utils/remote-run.ts` | 742 |
| `packages/tools/tests/chapter-doc.test.ts` | 737 |
| `packages/tools/tests/chapter-stage-tools.test.ts` | 721 |
| `packages/mcp/src/handlers.ts` | 715 |
| `packages/cli/src/commands/worker.ts` | 687 |
| `packages/tools/src/modification/browser-translate-server.ts` | 666 |
| `packages/core/src/text-split.ts` | 655 |
| `packages/cli/src/utils/remote-client.ts` | 644 |
| `packages/tools/src/core/llm-gate.ts` | 638 |
| `packages/tools/src/modification/browser-translate-server.test.ts` | 635 |

**Warning (300–600): 77 files** (tools 36, core 15, waypoint 8, cli 6, plugins 3, router 2,
webui 2, mcp 1, samples 2). Warning-only files are not blocking; they are printed and burned
down after the error set clears.

## Time

Planned: 12h
Estimated: 3h

## Steps

- [ ] Extend `scripts/lint-file-size.ts` (shared with the Markdown guard) with a `ts` config:
      `{ globs, ignores, warn: 300, error: 600 }`, `--kind ts`. Same output contract:
      `path: 1832 lines (error, limit 600)`, summary, exit 1 on error.
- [ ] `scripts/lint-file-size.test.ts` — boundary fixtures 300/301 and 600/601, generated-file and
      `dist` exclusions, `--json` shape, exit codes.
- [ ] `package.json` — `"lint:size:ts": "tsx scripts/lint-file-size.ts --kind ts"`; `lint:size`
      runs both kinds; wire into `pnpm lint` (therefore `pnpm ci:local`).
- [ ] Ratchet: commit `.file-size-baseline.json` with the 26 error files and have the guard fail
      only on **new** error-level files; baseline entries print as `error (grandfathered)`. Every
      split below removes its entry. Last step deletes the baseline file and the code path.
- [ ] Split batch 1 — `@mt/core` (lowest risk first): `text-split.ts` → `text-split/`
      (`tokens`, `sentences`, `units`); `types/domain.ts` → `types/domain/` (source/target/
      exchange/run types, re-export barrel); `secrets.ts` → `secrets/` (`embed`, `keyring`,
      `vault-refs`); `dsl.ts` → `dsl/` (`builder`, `ops`, `batch`, `retry`); `runner.ts` last →
      `engine/runner/` (`loop`, `resume`, `events`, `checkpoint-hooks`) — run
      `packages/core` tests after each move.
- [ ] Split batch 2 — `@mt/tools`: `index.ts` → per-directory barrels (`index.ts` keeps the same
      export list); `llm-context.ts`, `llm-gate.ts`, `translation-stage.ts`,
      `glossary-extractor.ts`, `browser-translate*.ts` → submodules by concern; tests
      `chapter-doc.test.ts`, `chapter-stage-tools.test.ts` → one file per `describe` group.
- [ ] Split batch 3 — `@mt/cli`: `explain.ts` (+ its 989-line test), `vault.ts`, `info.ts`,
      `worker.ts`, `remote-run.ts`, `remote-client.ts` → command-local modules
      (`explain/`, `vault/`, `remote/`); keep `register*Command` exports unchanged.
- [ ] Split batch 4 — `@mt/mcp` `handlers.ts` → handler groups; `@mt/waypoint`
      `md.test.ts` → per-behaviour tests; `samples/sample2-practical/scripts/compare-runs.ts` →
      `compare-runs/` modules.
- [ ] Split rules: target 150–250 lines per new file; one concern per file; `import type` for
      types; `.js` suffixes preserved; no new cross-package imports (`pnpm lint:ownership`);
      re-export everything that was public (`export * from './x.js'` only when the old module was
      a barrel); no `any`, no non-null assertions.
- [ ] Docs: `docs/steering/tech.md` (gate + thresholds + exclusions), `AGENTS.md` commands,
      `docs/steering/structure.md` (new submodule layouts). `docs/SKILL.md` unchanged (no
      CLI/DSL/tool surface change).
- [ ] Gates per batch: package `vitest run`, `pnpm typecheck`, `pnpm lint`; final:
      `pnpm test`, `pnpm test:gpu`, `pnpm ci:local`, `pnpm build:bin && pnpm smoke:bin`,
      `pnpm annotations` diff empty.

## Done when

- [ ] `pnpm lint:size:ts` exits 0 with **0 files >600** and the baseline file deleted
- [ ] All 26 oversized files split; original import paths still resolve (re-exports)
- [ ] `pnpm annotations` output unchanged; no DSL/tool/URI/CLI surface change
- [ ] Warning list (77 files) printed and recorded for follow-up burn-down
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:gpu`, `pnpm ci:local`,
      `pnpm build:bin && pnpm smoke:bin` reported green
<!-- provenance: row=50bcb39a972c -->
