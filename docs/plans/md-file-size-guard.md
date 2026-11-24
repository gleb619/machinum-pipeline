# Markdown file-size guard (warn >150, error >300) + split oversized docs

## Keywords

Keywords: scripts/lint-file-size.ts, scripts/lint-file-size.test.ts, package.json, .markdownlint-cli2.jsonc, docs/steering/tools.md, docs/steering/core.md, docs/steering/layout.md, docs/steering/waypoint.md, docs/steering/cli.md, docs/steering/colors.md, docs/guiding/lifecycle.md, docs/guiding/installation.md, docs/guiding/vault.md, docs/guiding/sft-model.md, docs/SKILL.md

## Goal

Add a CI gate for hand-written Markdown:

| Lines | Result |
| --- | --- |
| `> 150` | **warning** (printed, exit 0) |
| `> 300` | **error** (exit 1) |

Oversized files are split into a short index page + focused pages; the gate then blocks new
growth. No content loss; all cross-links stay valid.

### Scope (same surface as the docs lint gate)

Include: `.markdownlint-cli2.jsonc` globs — `docs/**/*.md`, `README.md`, `AGENTS.md`,
`CLAUDE.md`, `samples/*/README.md`.

Exclude, with a documented reason in the script config:

- existing ignores: `**/*.ignore.md`, `docs/plans/**`, `docs/superpowers/**`, `docs/features/**`;
- `docs/ideas/**` — scratch idea dumps (convention: rename raw notes to `*.ignore.md`);
- `docs/SKILL.md` — single-file install payload consumed by `mt skill` /
  `packages/cli/scripts/gen-skill.mjs`; splitting breaks the skill contract;
- `docs/kanban.md` — machine-mutated board (grows with task count).

## Inventory (2026-11-20, scoped)

- **Error (`>300`): 10 files** — `docs/guiding/sft-model.md` 1403,
  `docs/steering/tools.md` 1356, `docs/steering/core.md` 924, `docs/steering/layout.md` 654,
  `docs/steering/waypoint.md` 598, `docs/guiding/lifecycle.md` 522,
  `docs/guiding/installation.md` 405, `docs/steering/cli.md` 382,
  `docs/steering/colors.md` 340, `docs/guiding/vault.md` 320.
- **Warning (150–300): 18 files** — router 293, architecture 258, webui 240,
  remote-browser-translate 232, uc 228, samples 214, structure 201, tech 171, AGENTS 165,
  CLAUDE 165, roadmap, kanban-compose, and the rest (full list printed by the new script).

## Time

Planned: 6h
Estimated: 1h30m

## Steps

- [ ] `scripts/lint-file-size.ts` — shared engine, `md` config entry
      `{ globs, ignores, warn: 150, error: 300 }`. Count physical lines, honour
      `--kind md`, `--json`, `--verbose`. Output one line per offender
      (`path: 1403 lines (error, limit 300)`), a summary count, exit 1 when any error exists.
      Print warnings but do not fail on them. No `console.*`-in-runtime rule applies — this is a
      repo script; plain stdout is fine.
- [ ] `scripts/lint-file-size.test.ts` — temp-dir fixtures: 150/151 and 300/301 boundaries,
      ignore globs, `docs/SKILL.md`/`docs/kanban.md` exclusions, exit codes, `--json` shape.
- [ ] `package.json` — add `"lint:size": "tsx scripts/lint-file-size.ts"` and
      `"lint:size:md": "tsx scripts/lint-file-size.ts --kind md"`; wire `lint:size` into
      `pnpm lint` after `lint:md` so `pnpm ci:local` inherits it.
- [ ] Split the 10 error files (one commit each; index + sections, ~100–250 lines/page):
      - `docs/steering/tools.md` → `docs/steering/tools/{README,core,normalization,modification,verification,stubs}.md`;
      - `docs/steering/core.md` → `core/{README,domain,dsl,engine,uri}.md`;
      - `docs/steering/layout.md` → `layout/{README,contract,studio,tui}.md`;
      - `docs/steering/waypoint.md` → `waypoint/{README,sources-targets,schemes}.md`;
      - `docs/steering/cli.md` → `cli/{README,commands,pipeline-loading}.md`;
      - `docs/steering/colors.md` → `colors/{README,ramps,tokens,themes}.md`;
      - `docs/guiding/lifecycle.md` → `lifecycle/{README,states,resume}.md`;
      - `docs/guiding/installation.md` → `installation/{README,node,docker,binary}.md`;
      - `docs/guiding/vault.md` → `vault/{README,backends,references}.md`;
      - `docs/guiding/sft-model.md` → `sft-model/{README,data,training,eval}.md`.
- [ ] Update `docs/README.md` map, AGENTS.md steering table and every inbound link
      (`grep -rn 'steering/tools.md' docs samples README.md AGENTS.md`); keep old filenames only
      where a stable link is required (then make them ≤150-line indexes).
- [ ] Document the gate in `docs/steering/tech.md` (commands + thresholds + exclusions) and
      `AGENTS.md` commands list. Bump `docs/SKILL.md` only if a CLI command changes (expected: no).
- [ ] Gates: `pnpm lint` (guard green, warnings listed), `pnpm typecheck`, `pnpm test`,
      `pnpm ci:local`.

## Done when

- [ ] `pnpm lint:size:md` exits 0 and reports **0 files >300**
- [ ] Boundary/ignore behaviour covered by `scripts/lint-file-size.test.ts`
- [ ] All 10 error files replaced by index + split pages; no duplicated content; links resolve
- [ ] `docs/SKILL.md` drift test still green; `mt skill` output unchanged
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm ci:local` reported green
- [ ] Remaining warning list captured in the task comments for follow-up burn-down
<!-- provenance: row=d5af14648c4f -->
