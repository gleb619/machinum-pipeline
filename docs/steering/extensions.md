# Extensions

← [Architecture](../guiding/architecture.md)

## Chrome Extension

Path: `packages/chrome/`  
Manifest V3. Scrapes chapters from web editor tabs and auto-uploads them to a running `mt` backend.

### Architecture

```text
packages/chrome/src/
├── background/
│   └── background.ts   # Service worker: upload POST + typeContent routing, owns fetch
├── content/
│   └── content.ts      # Content script: scrapePage() DOM extract + typeIntoEditor() (T198)
├── popup/
│   └── popup.ts        # Popup UI: scrapeBtnClick, saveSettings/loadSettings, setStatus
├── tab-target.ts       # resolveTargetTab()/findTargetTab() — which tab a scrape/read targets
└── messages.ts         # Message type definitions (popup ↔ background ↔ content)
```

### Communication Flow

1. User clicks "Scrape" in popup → `findTargetTab()` picks a real web tab (the popup opened as a
   tab would otherwise be the "active" one and get scraped instead of the page)
2. Popup asks that tab's `content.ts` → `scrapePage()` returns `{ title, content }`
3. Popup POSTs the item to the backend; the `upload` message path routes the same payload through
   `background.ts` (service worker owns `fetch`, so uploads survive the popup closing)
4. `typeContent` (UC043): popup → background → content script writes the chapter into the editor
   the user named by `selector`
5. Status shown in popup via `setStatus()`

### `messages.ts`

Typed message shapes for cross-context messaging. Always use these types — never raw `chrome.runtime.sendMessage` with untyped payloads.

### Module Loading Contract

Chrome loads each context with different rules, and the build must match them (`manifest.arch.test.ts`
asserts all four):

- `background.type: "module"` — the service worker imports `tab-target.js`, so it needs ESM.
- Popup page: `<script type="module" src="popup.js">` — same reason.
- Content scripts are **classic scripts**: `content.ts` may not contain a top-level `import` or
  `export`, not even `import type` (TypeScript then marks the file a module and appends
  `export {};`, and injection fails with `Unexpected token 'export'`). Message shapes arrive as
  `type X = import('../messages.js').X` aliases instead.
- `chrome.scripting.executeScript` is promise-based in MV3; the callback form silently never
  reaches `sendResponse`.

### Key Constraints

- MV3: service worker (no persistent background page)
- Content scripts can only access DOM — no Node.js APIs
- Upload target: `mt` backend `/api/runs` or a configurable HTTP endpoint
- Backend URL defaults to `http://localhost:3000` — the `mt serve` admin API that serves
  `POST /api/runs/:id/items`. Port 7777 is the **router** (LLM gateway) port and has no runs API.
  The popup lets the user change the URL; `host_permissions` covers `http://localhost/*` and
  `http://127.0.0.1/*` (a portless Chrome match pattern covers every port), so a custom
  `mt serve --port <p>` works without touching the manifest.
- `typeContent` reports the editor it hit: `value` (input/textarea, `.value` + synthetic
  `input`/`change`), `contenteditable` (`execCommand('insertText')` over a selected host, which
  emits a **trusted** `input` event — T198), or `none` (selector missing or not an editable:
  never a silent success).
- Does **not** import from any `@mt/*` package (browser environment)

### Tests

```text
packages/chrome/tests/                    # unit + static arch, part of `pnpm test`
├── manifest.arch.test.ts                 # manifest shape, permissions, module loading contract
└── tab-target.test.ts                    # pure target-tab resolution, no chrome.* calls

packages/chrome/tests-e2e/                # real Chrome, opt-in only (`pnpm test:chrome`)
├── scrape-upload.e2e.test.ts             # UC042 scrape POST + UC043 upload/typeContent
├── fixture-server.ts                     # chapter page + recording stub backend (loopback)
└── extension-browser.ts                  # launches Chrome, loads dist/ unpacked
```

`vitest.config.ts` only includes `tests/**`, so the default `pnpm test` never opens a browser.
`pnpm test:chrome` (= `pnpm --filter=@mt/chrome-extension run test:e2e`) builds first and runs
`vitest.e2e.config.ts`. Without a browser the suite prints `[chrome-e2e] SKIPPED — …` plus the
reason (`MT_CHROME_PATH`, missing `playwright-core`, missing `dist/manifest.json`) and skips — loud,
never silent. Chrome comes from `MT_CHROME_PATH` or the system install: this host has no Playwright
browser builds, only `playwright-core`, so `--load-extension` does not work (Chromium's default args
disable extensions) and the harness instead connects over CDP and calls
`Extensions.loadUnpacked({ path })` on the `dist/` build.

### Build

`tsc -p tsconfig.build.json` emits with `rootDir: src`, so `dist/` mirrors `src/`:
`dist/background/`, `dist/content/`, `dist/popup/`, `dist/messages.js`, and `dist/tab-target.js`.
The build then copies `manifest.json` to `dist/manifest.json` and `src/popup/popup.html` to
`dist/popup/popup.html`. The manifest paths are relative to `dist/` (`popup/popup.html`,
`background/background.js`, `content/content.js`), so `dist/` is a complete unpacked extension —
that is the directory to load in `chrome://extensions` (developer mode) and the one the e2e
harness loads. `tsconfig.json` (typecheck) additionally covers `tests/` and `tests-e2e/`.

---

## VS Code Extension

Path: `packages/vscode/`  
Provides `mt.json` JSON schema validation, DSL hover information, a "Run pipeline" code lens, a graph panel beside the editor, and Activity Bar views. The graph panel hosts the shared `@mt/components` Vue graph in a webview — contract in [layout.md §11](layout.md).

### Architecture (VS Code)

```text
packages/vscode/src/
├── extension.ts          # activate()/deactivate() — registers providers, commands and listeners
├── codelens-provider.ts  # CodeLensProvider — adds "Run pipeline" and "Show graph" above definePipeline()
├── dsl-docs.ts           # DSL hover docs (pure module — no vscode import) + docsFor() lookup
├── hover-provider.ts     # HoverProvider — resolves the hovered word to DSL docs
├── graph-panel.ts        # GraphPanel — WebviewPanel beside the editor, postMessage host
├── activity-views.ts     # Pipelines/Runs TreeDataProvider + StatusBarItem
├── explain-command.ts    # runs `mt explain --json` (pure argv/parse helpers)
├── explain-model.ts      # explain JSON → graph wire model (pure)
├── webview-html.ts       # nonce CSP document for the graph webview (pure)
└── run-state.ts          # parses `.mt/runs/<id>/state.json` for the Runs view
```

### Features

**JSON Schema** (`packages/vscode/schemas/`):

- `mt.json` schema — validates `mt.json` project config files
- Registered via `contributes.jsonValidation` in `package.json`

**Hover Provider** (`hover-provider.ts` + `dsl-docs.ts`):

- `provideHover()` — resolves the word under the cursor via `document.getText(wordRange)`
- `docsFor(word, precedingChar)` (`dsl-docs.ts`) — builder ops resolve only when the word is a
  method call (preceded by `.`); `definePipeline` resolves as a plain identifier; anything else
  gets no hover
- Docs cover `definePipeline` plus the 10 builder ops (`from`, `use`, `useAll`, `to`, `batch`,
  `flatMap`, `fork`, `subflow`, `tap`, `log`) — kept in sync with `packages/core/src/dsl.ts`
- `dsl-docs.ts` is a pure module (no `vscode` import) so the lookup is unit-testable

**Code Lens Provider** (`codelens-provider.ts`):

- `provideCodeLenses()` — scans for `definePipeline()` calls
- Adds "▶ Run pipeline" and "Show graph" code lenses above each pipeline definition
- "Run pipeline" triggers `mt run <file>` in a terminal; "Show graph" opens the graph panel

**Graph panel** (`graph-panel.ts`):

- Opens in `ViewColumn.Beside` with `retainContextWhenHidden` off.
- `localResourceRoots` is `media/` only. The document uses a nonce CSP (`webview-html.ts`).
- The webview loads `media/webview.js?view=graph&declared=<path>`. This is the shared `@mt/components` bundle in graph mode.
- The extension answers `getGraph` by running `mt explain --json` in the workspace root and mapping the model with `explain-model.ts`.
- The pane sends `revealLine` on node select. The extension calls `showTextDocument` and `revealRange` on the step's `loc`.
- On save (`onDidSaveTextDocument`, debounced 500 ms) the panel posts `refreshGraph`. On active editor change it posts `openGraph`.
- `mt explain` imports the pipeline module. The extension requires workspace trust and rejects untrusted workspaces in `package.json`.

**Activity Bar and status bar** (`activity-views.ts`):

- `mt.pipelines` lists `**/pipelines/*.ts`. Selecting a file runs `mt.showGraph`.
- `mt.runs` reads `.mt/runs/*/state.json` and opens the state file.
- The `StatusBarItem` shows the active pipeline and its step count.

**CLI path**: the `mt.cliPath` setting defaults to `mt`. Set it to the workspace CLI when `mt` is not on `PATH`.

### Key Constraints (VS Code)

- VS Code extension API only — no Node.js fs direct access, use `vscode.workspace.fs`
- Does **not** import from any `@mt/*` package at runtime (VS Code extension environment); the only allowed coupling is the prebuilt `@mt/components` webview bundle copied into `media/` at build time
- Communication with running `mt` processes is via terminal commands, not direct process spawning; the graph webview is the exception: it may run `mt explain --json` (read-only, workspace-trust gated)

### Tests (VS Code)

```text
packages/vscode/tests/
├── package.arch.test.ts      # Manifest, contributions, architecture markers
├── hover-docs.test.ts        # Hover doc lookup — every op documented, unknown words not
├── graph-model.test.ts       # explain model → graph wire nodes/edges/branches
├── explain-command.test.ts   # `mt explain --json` argv and payload parsing
├── webview-html.test.ts      # nonce CSP, local-only assets, graph query
└── run-state.test.ts         # Runs view state parsing and icons
```

### Build (VS Code)

`pnpm --filter=mt-vscode build:webview` builds `@mt/components` in webview mode and copies `webview.js` and `webview.css` into `packages/vscode/media/`. `vscode:prepublish` runs the same copy after `tsc`, so `vsce package` always ships the current bundle. Load the extension via "Extension Development Host" in VS Code (F5).

Packaging: `npx @vscode/vsce package --no-dependencies`. vsce runs `vscode:prepublish` first. `.vscodeignore` ships only `dist/`, `media/`, and `schemas/`; `src/`, `tests/`, and `scripts/` stay out. `tests/package.arch.test.ts` guards the contract: the webview document has a nonce CSP, references no `http(s)` URL, and `src/` has no runtime `@mt/*` import.
