# File explorer API (T419)

← [webui](../webui.md)

Read-only project file access behind the sidebar Explorer panel.

## Routes

- `GET /api/fs/tree?path=<rel>` → `{ path, entries: [{ name, path, type: 'file' | 'dir' }], truncated }` —
  depth-1 listing under the serve root (missing `path` = root), directories first, then files, each sorted
  by name; capped at 500 entries (`truncated: true` beyond).
- `GET /api/fs/file?path=<rel>` → `{ path, text, truncated }` — UTF-8 body capped at 256 KiB
  (`MAX_FILE_BYTES`); longer files arrive cut with `truncated: true`.

## Safety

Both routes live in `server/utils/fs-explorer.ts` and share one guard:

- Wire paths are validated with `normalizeSyncPath` (no absolute paths, no `..`, no backslashes, no NUL) →
  400 `Invalid path`; `resolveInsideRoot` adds the lexical root check → 400 `Path outside project`.
- Secrets are never listed and never served, even when requested directly: `.env`, `.env.*`, `*.env`,
  `vault.json`, `*.vault.json`, `*.kdbx`, `*.embed.json`, `*.key`, `*.pem`, `secrets.embed.json` →
  403 `Forbidden path`. Same for any path under `.git`, `node_modules` or `.pnpm-store`.
- Symlinks are skipped in listings; missing paths → 404; a file passed to `tree` (or a directory passed to
  `file`) → 400.
- `.mt/runs/<id>/logs/**` stays browsable so run logs open from the tree.

## Client

The Explorer panel (`shell/SidebarExplorer.vue`) fetches children lazily per expanded directory and persists
expanded paths in `settings.ui.sidebar.explorer.expanded` through `/api/ui/settings` (array of strings,
capped at 200 server-side and client-side). Opening a row emits a document tab: a declared pipeline opens
`pipeline:<declared>`, `.mt/runs/<id>/logs/*` opens `run:<id>`, everything else opens the read-only
`file:<path>` viewer tab (`views/FileView.vue`, lazy Monaco read-only host `panes/FileCodeViewer.vue`,
hash `#/file/<path>`).
