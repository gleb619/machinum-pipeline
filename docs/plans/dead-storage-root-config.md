# T168 — Remove dead mt.json storage.root (never read, .mt hard-coded)

## Keywords

Keywords: packages/core/src/config.ts, storage.root, DEFAULT_MT_CONFIG, .mt, mt init

## Goal

`packages/core/src/config.ts:29-31` types `MtConfig.storage.root` and `DEFAULT_MT_CONFIG.storage.root = '.mt'` (l.66-68), but nothing reads it (grep `storage` across `packages/*/src` + `backend/server`: no consumer). Every consumer hard-codes `'.mt'` (21 sites: `packages/cli/src/commands/{resume,inspect}.ts`, `packages/backend/server/routes/api/runs/*`, `utils/run-dir.ts`, runner Store root, ...). A user who sets `"storage": {"root": "state"}` in `mt.json` gets no error and state still goes to `.mt/` — and `docs/architecture.md` documents `.mt/` as fixed. Decision (no product input needed, matches architecture.md): remove the dead key. End state: `storage` removed from `MtConfig` and the default; `mt init` template (if it emits it) and `docs/steering/*` have no mention; `readMtConfig`/`loadGlobalContext` log a one-line warning if an existing `mt.json` still contains `storage` ("ignored; state lives in .mt/").

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Failing test in `packages/core/tests/` (config): `loadGlobalContext` on an mt.json with `storage.root` warns once and still resolves; `DEFAULT_MT_CONFIG` has no `storage`
- [ ] Remove `storage` from `MtConfig` + `DEFAULT_MT_CONFIG`; grep `packages/cli/src/commands/init.ts` and `samples/*/mt.json` for the key and drop it
- [ ] Add the ignored-key warning in `loadGlobalContext`
- [ ] `pnpm lint && pnpm typecheck`; `pnpm build:bin`; `pnpm smoke:bin`

## Done when

- `pnpm --filter=@mt/core exec vitest run config` exits 0 incl. new test
- `grep -rn "storage" packages/core/src/config.ts` shows only the warning text
- `pnpm lint && pnpm typecheck` exit 0
<!-- provenance: row=05708640e9eb layout=347ba342e2da -->
