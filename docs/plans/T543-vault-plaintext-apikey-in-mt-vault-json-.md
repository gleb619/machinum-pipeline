# T543 — vault: plaintext apiKey in ~/.mt/vault.json blocks every mt run before a pipeline loads

## Keywords

Keywords: vault load validation, plaintext apiKey rejection, packages/core/src/vault.ts:230, loadVault, vault.test.ts, ~/.mt/vault.json, MT_VAULT

## Goal

One stale entry (`openrouter-loop`, plaintext `apiKey`) in `~/.mt/vault.json` aborts every `mt` command at vault load (`packages/core/src/vault.ts:230`), before any pipeline is chosen. A vault entry that a run never resolves must not block the run. Load must keep the entry, report it once, and throw only when a pipeline actually resolves that entry.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add a regression test in `packages/core/tests/vault.test.ts`: a vault with one valid entry and one plaintext entry loads without throwing; resolving the valid entry works; resolving the plaintext entry throws the existing `plaintext apiKey` message naming that entry.
- [ ] Change `loadVault` (`vault.ts:230`) to record the plaintext entry instead of throwing: keep its raw refs, and report it through the existing per-entry error callback (`vault.ts:165`).
- [ ] Make every resolver path that reads an entry (`getVaultEntry`, router upstreams, CLI secret lookup) throw the plaintext message at resolve time, naming the entry and the fix (`vlt:`/`keepass:`/`secrets:` ref, `MT_VAULT` path).
- [ ] Log one `[WARN]` line through `formatLogLine` at load so the stale entry is visible without failing the run.

## Done when

- `pnpm --filter=@mt/core exec vitest run tests/vault.test.ts tests/vault-write.test.ts` passes.
- With a plaintext entry in the vault, `mt inspect` (a non-vault command) exits 0 and prints one WARN naming that entry.
- `pnpm --filter=@mt/router exec vitest run tests/vault-upstreams.test.ts` passes.
<!-- provenance: row=111eac6deb5e -->
