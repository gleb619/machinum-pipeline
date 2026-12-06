# Vault — security, router, llm.use

> Part of [the vault guide](../vault.md).

## Security

- Plaintext keys never reach disk in the vault file; resolved values are never written back to the vault,
  checkpoints, meta or logs.
- `.mt/vault*`, `vault.json`, `*.vault.json`, `*.kdbx` and `*.secrets.json` are gitignored. Never
  commit real vaults, databases or encrypted stores.
- `saveVault` writes atomically with mode 0600.
- `GlobalContext.vault` is non-enumerable: excluded from `JSON.stringify`, spreads, checkpoints, meta, logs.
- Use `maskVault()` before displaying/logging any entry.

### Caveats — what the secrets store does and does not protect

- **Default password is public.** Without `MT_SECRETS_PASSWORD(_FILE)` or a `master.key` file the store
  is sealed with a built-in password that ships in the source. That is obfuscation, not protection:
  anyone who gets the store file can open it. `mt init` avoids this by generating a private master
  key; for older installs run `mt vault master-key generate --rekey` *before* adding production keys.
- **Master key file = the store's lock.** Back up `.mt/master.key` (or `~/.mt/master.key`): losing it
  makes the stored secrets unrecoverable. It is gitignored (`.mt/master.key`, `*.key`); never commit
  it, and keep it 0600. A project key shadows a user-level store opened without it.
- **Re-key is not re-encrypt.** `secrets-rekey` only re-wraps the keyring under the new master password;
  the encryption keys stay the same. If a store was ever exposed under the default (or an old) password,
  also run `mt vault secrets-keyring rotate --reencrypt` and `secrets-keyring rm <old-kid>`, and rotate the
  upstream secrets themselves at the provider — an attacker who copied the old file still holds the old
  keys and the old ciphertexts.
- **Rotation does not revoke.** Rotating an encryption key or a secret value protects future use only.
  Copies of an older store file stay readable with their old password; secrets exposed that way must be
  revoked at the issuer.
- **Metadata is plaintext.** Secret names, `kid`s and timestamps in the store file are not encrypted.
- **Memory and process scope.** Resolved secrets live in process memory for the run (`GlobalContext.vault`);
  anyone who can read the process or its environment (`MT_SECRETS_PASSWORD`, `/proc`) can read them. Prefer
  `MT_SECRETS_PASSWORD_FILE` with 0600 over an inline env var.
- **No plaintext fallback, no migration.** A plaintext `apiKey`/`apiKeys[]` entry is kept at load with one
  warning; using it fails, and writes reject it. Put keys in a backend with `mt vault add --api-key` or the
  `secrets-*` / `keepass-*` / `vlt` commands.
- **Backends differ.** `vlt:` and `keepass:` delegate protection to those tools; their strength is theirs,
  not this store's.

## Router

`@mt/router` reads the same files with its own copy of the reader (`packages/router/server/utils/vault-reader.ts`; the router
is standalone, keep formats in sync). Each entry becomes an upstream named after the entry, routed as `<entry>/<model>`:
`ollama` -> ollama, `openai`/`custom` -> openai-compat (needs `baseUrl`), `openrouter` -> keys join the default `openrouter`
pool (after `OPENROUTER_API_KEYS`). `anthropic` is skipped with a warning, `router` entries are ignored by the router itself (they are client-side refs, below). Env upstreams
(`MT_ROUTER_UPSTREAMS`, `MT_ROUTER_OLLAMA_URL`) win on name conflicts. Edits are picked up without restart (mtime check, at
most every 2s); a broken file keeps the previous entries. `secrets:` refs resolve synchronously in the
same poll; `keepass:` refs refresh in the background. Key values are never logged or returned by the
router API.
Router side in detail: [steering/router.md](../../steering/router.md) (upstreams, routing prefixes, hot reload, keyless
security model); end-to-end flows: [uc.md](../uc.md) (UC063–UC067).

## Using a vault entry (`llm.use`)

```json
{ "settings": { "llm.use": "@vault/local-ollama/llama3" } }
```

`llm.use` (mt.json `settings`), env `MT_LLM_USE`, and a `use` field on the per-call / tool / `meta.llm`
LLM config layer all take a ref. It expands (from `ctx.run.global.vault`; tools never read files)
into one layer: `provider`, `baseUrl`, `apiKey`/`apiKeys`, `headers`, `model` (ref model, else
`defaultModel`). The first ref found wins: call input > tool > `meta.llm` > settings `llm.use` > `MT_LLM_USE`.

Precedence (per field, first defined wins):
`input > tool > meta.llm > settings llm.* > vault expansion > provider env (MT_OLLAMA_*) > preset defaults > MT_LLM_* env > defaults`.
So explicit `llm.model` etc. beat the vault; the vault beats env/preset defaults (preset default models and
endpoints of `ollamaTool` / `openrouterFree` / `openrouterPool` are defaults, not pins). Presets still pin
the **provider**: a vault entry of another provider (e.g. `openrouter` entry with `ollamaTool`) throws an
error naming the ref. `pickLlmTool` pins the backend chosen by `MT_LLM_TOOL` / `llm.tool` the same way, so a
stale paid `llm.use` in `mt.local.json` cannot silently outrank the env. `openrouterPool` skips its sticky
model pin whenever a layer above the preset defaults picked the model (vault ref, mt.json `llm.model`,
`meta.llm`, per-call input), so no pin is created.

Errors: unknown entry / model (not in `models`) / no vault loaded name the ref and never contain secrets.
`resolved.sources` reports `vault:<entry>`; `meta.llm` still ignores `apiKey(s)`; nothing from the vault
reaches meta, checkpoints or logs.

Sample pickers (`packages/tools/src/core/llm-picker.ts`, used by both samples) pass `MT_LLM_USE` / `settings.llm.use`
to the chosen tool; without an explicit `MT_LLM_MODEL` / `llm.model` the vault model is used.

## Router entry (client side)

A `router` entry points `llm.use` at the router; no upstream key is needed (the router holds them). `apiKey` is
optional and, if set (as a ref, e.g. `secrets:router-token`), is sent as the router token (`MT_ROUTER_TOKEN` equivalent). Models are routable ids; list them
with `listRouterModels()` (`GET /api/models`). All values below are fake.

```json
{ "version": 1, "entries": {
  "rt":   { "provider": "router", "baseUrl": "http://localhost:7777", "defaultModel": "openrouter/free" },
  "rtol": { "provider": "router", "baseUrl": "http://localhost:7777", "defaultModel": "ollama/gemma4:latest",
            "apiKey": "secrets:router-token" }
} }
```

`llm.use: "vault://rt"` runs the free OpenRouter model through the router; `vault://rt/ollama/gemma4:latest` picks
a model per ref.
