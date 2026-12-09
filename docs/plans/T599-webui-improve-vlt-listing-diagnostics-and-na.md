# T599 — webui: improve vlt listing diagnostics and name parsing

## Keywords

Keywords: packages/webui/server/utils/secrets-vlt.ts, listVltNames, parseVltFind, execFile, vlt find, warning, secrets-inventory.ts

## Goal

`listVltNames()` turns every `vlt find` failure into one `vlt find failed` error, and
`vltBackend()` turns every failure into "session locked or expired". A timeout, a missing binary,
a permission error, a corrupt config and a locked session are therefore indistinguishable.

`parseVltFind()` splits on two or more spaces. A name that contains such a run is truncated.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Return a typed error from `listVltNames()` with the exit code, signal and a short stderr summary.
- [ ] Map timeout, `ENOENT`/`EACCES`, non-zero exit and login-required output to four distinct warnings in `vltBackend()`.
- [ ] Parse the `ID  NAME  LABELS` table by header column offsets when the header exists; keep the current split as the fallback.
- [ ] Add parse fixtures: header plus rows, empty output, names with single and double spaces, ANSI escapes.
- [ ] Tests: one case per warning class in `tests/api/secrets.test.ts`.

## Done when

- A dedicated `secrets-vlt` unit test exits 0 for the parse fixtures.
- `pnpm --filter=@mt/webui exec vitest run tests/api/secrets.test.ts` exits 0 with the four warning classes.
- `pnpm --filter=@mt/webui run typecheck` and `pnpm lint` exit 0.
<!-- provenance: row=029aa08bf3f5 -->
