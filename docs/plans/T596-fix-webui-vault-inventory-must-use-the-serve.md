# T596 — fix(webui): Vault inventory must use the served project root and report true key presence

## Keywords

Keywords: packages/webui/server/routes/api/secrets.ts, packages/webui/server/utils/secrets-inventory.ts, defaultSecretStorePath, masterKeyPaths, MT_PROJECT_ROOT, serveRootOf, present, mergeSimpleKeys

## Goal

`GET /api/secrets` passes `serveRootOf(event)` to `buildSecretsInventory()`. The inventory then
calls `defaultSecretStorePath(env)` and the master-key lookup reads `MT_PROJECT_ROOT` from the
process env (`packages/core/src/secrets/paths.ts:70,95`). When `mt serve` runs from another
directory and the browser selects a project with the `x-mt-project` header, the inventory misses
`<servedRoot>/.mt/master.key`. A store encrypted with that project key then fails to list.

`mergeSimpleKeys()` and `mergeKeepassKeys()` report `present: null` for a referenced key when the
listing failed. When the store file is absent, the key is known absent; it must be `false`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Build a scoped env `{ ...process.env, MT_PROJECT_ROOT: projectRoot }` inside `secrets-inventory.ts` and use it for every backend call.
- [ ] Pass the scoped env to `defaultSecretStorePath`, `listSecretEntries`, `findVlt`, `listVltNames`, `defaultKeepassPath`, `listKeepassEntries` and the master-key check.
- [ ] Report `present: false` for every referenced key when the store or database file is missing; keep `null` only for an unreadable backend whose contents are unknown.
- [ ] Render `location` relative to the served project root when the path is inside it.
- [ ] Tests: served root with a different cwd, project-local master key, absent store, property test that a missing file never yields `present: null`.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/secrets.test.ts` exits 0 with the cwd/root and presence cases.
- A project served through `x-mt-project` lists keys encrypted with its own `.mt/master.key` while `mt serve` runs from `/tmp`.
- `pnpm --filter=@mt/webui run typecheck` and `pnpm lint` exit 0.
<!-- provenance: row=b2716b1f0e9a -->
