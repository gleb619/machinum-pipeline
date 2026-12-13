# T613 — feat(webui): give the file viewer full-file access when fs/file truncates

## Keywords

Keywords: packages/webui/server/utils/fs-explorer.ts, packages/components/src/views/FileView.vue, fs/file, truncated, range

## Goal

`GET /api/fs/file` returns at most 256 KiB. `FileView` labels the document `truncated` and gives
the user no way to read the rest. Add a bounded range or full-file path so large logs and JSON
artifacts stay inspectable.

## Design

Decision: extend the existing public route rather than add a second one.

- `GET /api/fs/file?path=…&offset=<bytes>&limit=<bytes>` returns
  `{ path, text, offset, nextOffset, size, truncated }`.
- Defaults: `offset=0`, `limit=256 KiB` (`MAX_FILE_BYTES`); one response is clamped to 1 MiB
  (`MAX_FILE_SLICE_BYTES`).
- `offset` past EOF yields an empty final slice with `nextOffset: null`. Negative or non-numeric
  bounds → 400. The existing secret deny-list runs before any range read.
- Slices end on a UTF-8 code-point boundary; `nextOffset` is the first byte of the next character.
- The client appends slices until 2 MiB, then stops and shows `full file exceeds 2 MiB`.

Approval: this plan predates the implementer run; the compose directive for T613 says to proceed
with the most reasonable assumption instead of blocking on an interactive approval. The decision
above is that assumption and is recorded here before implementation.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Add a design note for the public route change: extend `GET /api/fs/file` with `offset` and `limit`, or add a separate range route. Get explicit approval before implementation.
- [ ] Add failing API tests for offset zero, a middle slice, a slice past EOF, a limit above the cap, and a secret path.
- [ ] Return `{ path, text, offset, nextOffset, size, truncated }`; cap each response at 1 MiB and reject negative or non-numeric offsets.
- [ ] Add `file-view-load-more` to `FileView` for truncated text; append the next slice and keep the current view mode and scroll position.
- [ ] Stop at a documented total cap and show `full file exceeds 2 MiB` instead of growing memory without bound.
- [ ] Update `docs/steering/webui/fs-explorer.md` and `docs/steering/layout/studio.md` section 10.4b.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/webui exec vitest run tests/api` exits 0.
- A file larger than 256 KiB can be read in slices, and the secret deny-list still rejects `.env*`, vault and key paths.
- `pnpm lint && pnpm typecheck` exit 0.

<!-- provenance: row=f771ca0f73c5 -->
