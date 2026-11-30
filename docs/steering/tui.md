# @mt/tui

← [Architecture](../guiding/architecture.md)

Path: `packages/tui/`

Terminal UI for `mt serve`. **Skeleton** — no screens yet; the package exists so the layout
contract has a home and the layer rules are pinned before real screens land.

## Purpose

- Second skin of the admin UI (web skin: `@mt/components`) — see the two-skins contract in
  [layout.md](layout.md): same screens, names, buttons, state colours
- Talks to `mt serve` over HTTP only (`/api/*`) — never imports `@mt/webui`, `@mt/core` or
  any other `@mt/*` package
- Runs in the terminal; keyboard-first interaction (key mapping in [layout.md](layout.md) §7)

## Current state

- `src/index.ts` — `pingServer()` health probe (`GET /api/health`) + `TuiOptions`
- `src/api/search.ts` — search client (T423): `fetchSearch(baseUrl, q, { limit, offset, recent })` and
  `rebuildSearchIndex(baseUrl, pipeline?)` over `GET /api/search` / `POST /api/search/rebuild`.
  A 404 resolves to `{ status: 'not-built' }`; transport/HTTP failures resolve to `{ status: 'error' }`
  — the screen shows a toast, never crashes
- `src/search.ts` — the search screen's text contract: `SEARCH_LABELS` (same strings as the web
  `TEXT`), `SEARCH_KEYS`/`SEARCH_FOOTER`, `searchStatusLine()`, `highlightSnippet()` (hits wrapped
  in `[...]`), `formatSearchRow()` / `formatSearchList()` (empty list → "No results.")
- `tests/` — label assertions plus the import-layer guard; `pnpm --filter=@mt/tui test`
- Build/typecheck wired into turbo (`tsc`)
- Screen implementation: **OpenTUI + SolidJS** (`@opentui/core` + `@opentui/solid`), loaded via the OpenTUI skill
  (`opentui`). **Never React** (`@opentui/react`, `react`, `ink`) — signals/`createSignal`/`<For>`/`<Show>` only.
  Polling cadence and footer keys follow [layout.md](layout.md) §6/§7

## Rules

- Framework: SolidJS only. JSX compiles with `jsxImportSource: "@opentui/solid"` (tsconfig) and the OpenTUI Solid
  Babel/Bun preload; files holding JSX are `*.tsx`. Adding React is a review reject

- HTTP-only client: the import-layer rule in [structure.md](structure.md) forbids `@mt/*`
  imports here; `tests/layers.test.ts` pins it for every file under `src/`
- Labels, colours and empty/error strings come from [layout.md](layout.md) §4–§6 —
  never invent variants; add a label-assertion test per [layout.md](layout.md) §8
- Run against the same server as the webui: `mt serve` (local or `--detach`); pause/resume
  404 means "not live in this process" — surface as toast, not crash

## Running

```bash
pnpm build --filter=@mt/tui      # tsc -> dist/
pnpm typecheck --filter=@mt/tui
pnpm test --filter=@mt/tui       # label + import-layer tests
```
