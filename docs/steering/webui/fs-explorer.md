# File explorer API (T419)

← [webui](../webui.md)

Read-only project file access behind the sidebar Explorer panel.

## Routes

- `GET /api/fs/tree?path=<rel>` → `{ path, entries: [{ name, path, type: 'file' | 'dir' }], truncated }` —
  depth-1 listing under the serve root (missing `path` = root), directories first, then files, each sorted
  by name; capped at 500 entries (`truncated: true` beyond).
- `GET /api/fs/file?path=<rel>[&offset=<bytes>][&limit=<bytes>]` →
  `{ path, text, offset, nextOffset, size, truncated }` — one UTF-8 byte slice. Without
  `offset`/`limit` it serves the first 256 KiB; each slice is capped at 1 MiB
  (`MAX_FILE_SLICE_BYTES`). `nextOffset` is the next unread byte, or `null` at EOF; `truncated`
  mirrors `nextOffset !== null`. An `offset` past EOF returns an empty final slice. Slices end on a
  UTF-8 code-point boundary so `nextOffset` never splits a character. Negative or non-numeric bounds
  → 400.

## Safety

Both routes live in `server/utils/fs-explorer.ts` and share one guard:

- Wire paths are validated with `normalizeSyncPath` (no absolute paths, no `..`, no backslashes, no NUL) →
  400 `Invalid path`; `resolveInsideRoot` adds the lexical root check → 400 `Path outside project`.
- Secrets are never listed and never served, even when requested directly: `.env`, `.env.*`, `*.env`,
  `vault.json`, `*.vault.json`, `*.kdbx`, `*.secrets.json`, `*.key`, `*.pem`, `secrets.json` →
  403 `Forbidden path`. Same for any path under `.git`, `node_modules` or `.pnpm-store`.
- Symlinks are skipped in listings; missing paths → 404; a file passed to `tree` (or a directory passed to
  `file`) → 400.
- `.mt/runs/<id>/logs/**` stays browsable so run logs open from the tree.

## Client

The Explorer panel (`shell/SidebarExplorer.vue`) fetches children lazily per expanded directory and persists
expanded paths in `settings.ui.sidebar.explorer.expanded` through `/api/ui/settings` (array of strings,
capped at 200 server-side and client-side). Opening a row emits a document tab: a declared pipeline opens
`pipeline:<declared>`, `.mt/runs/<id>/logs/*` opens `run:<id>`, everything else opens the read-only
`file:<path>` viewer tab (hash `#/file/<path>`). The Pipelines sidebar panel (`shell/SidebarPipelinesTree.vue`)
uses the same tree API and merges the registered pipeline rows with project folders. It keeps
expansion per project in `localStorage['mt-pipelines-tree:<projectId>']` (200-path cap) and, while a
filter is active, loads depth-1 listings sequentially for at most 50 folders to find matches in
unloaded folders. A project switch clears cached children before loading the new project root.

`views/FileView.vue` selects a view by extension: markdown renders with a YAML frontmatter header and a
Rendered/Source switch; JSON/JSONL offer Table/Tree/Pretty/Raw; log/text/code files offer Source/Text.
A truncated file shows **Load more** (`file-view-load-more`), which appends the next slice at
`nextOffset` (1 MiB per click) without changing the view mode or scroll position. The viewer stops
accumulating at 2 MiB and then shows `full file exceeds 2 MiB` instead of growing memory without bound.
The JSON Table mode detects arrays of objects and object maps, so artifacts such as `vocabulary.json`,
`stats.json`, `entities.json`, `book.json`, `names.json`, `chapter-map.json` and `titles.json` read as
sortable HTML tables. Chapter markdown exposes **Compare**, which loads the EN/RU counterpart and syncs
the two scroll positions.
