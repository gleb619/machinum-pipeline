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

`tsc -p tsconfig.build.json` → `dist/`, then `manifest.json` and `src/popup/popup.html` are copied
so `dist/` is a complete unpacked extension — that is the directory to load in `chrome://extensions`
(developer mode) and the one the e2e harness loads. `tsconfig.json` (typecheck) additionally covers
`tests/` and `tests-e2e/`.

---

## VS Code Extension

Path: `packages/vscode/`  
Provides `mt.json` JSON schema validation, DSL hover information, and a "Run pipeline" code lens. Planned: hosts the shared `@mt/components` Vue UI (graph, runs, router) in a webview, so pipeline `.ts` files are worked on locally in VS Code with the same components as the web admin — contract in [layout.md §11](layout.md).

### Architecture (VS Code)

```text
packages/vscode/src/
├── extension.ts          # activate()/deactivate() — registers providers
├── codelens-provider.ts  # CodeLensProvider — adds "Run pipeline" above definePipeline() calls
├── dsl-docs.ts           # DSL hover docs (pure module — no vscode import) + docsFor() lookup
└── hover-provider.ts     # HoverProvider — resolves the hovered word to DSL docs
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
- Adds "▶ Run pipeline" code lens above each pipeline definition
- Command: triggers `mt run <file>` in terminal

### Planned: shared Vue UI in a webview

- `packages/components` builds a webview bundle (`dist-webview/`, no Monaco, no CDN); `packages/vscode` copies it to
  `media/` at package time and serves it from a `WebviewPanel`/`WebviewViewProvider` with a nonce CSP.
- Components talk to the host through `HostAdapter` (`vscode-host.ts` = `postMessage` bridge). The editor is the
  native VS Code editor, not Monaco; the graph (Vue Flow) opens beside it and refreshes on save via `mt explain --json`.
- Full split of responsibilities, message protocol rules and delivery order: [layout.md §11](layout.md).
- Workspace trust is required before running `mt explain` (it executes the pipeline module).

### Key Constraints (VS Code)

- VS Code extension API only — no Node.js fs direct access, use `vscode.workspace.fs`
- Does **not** import from any `@mt/*` package at runtime (VS Code extension environment); the only allowed coupling is the prebuilt `@mt/components` webview bundle copied into `media/` at build time
- Communication with running `mt` processes is via terminal commands, not direct process spawning; the graph webview is the exception: it may run `mt explain --json` (read-only, workspace-trust gated)

### Tests (VS Code)

```text
packages/vscode/tests/
├── package.arch.test.ts   # Validates extension manifest, activationEvents, contributes
└── hover-docs.test.ts     # Hover doc lookup — every op documented, unknown words not
```

### Build (VS Code)

VS Code extensions use `vsce` for packaging. During development, load the extension via "Extension Development Host" in VS Code (F5).
