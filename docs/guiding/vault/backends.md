# Vault — secret backends

> Part of [the vault guide](../vault.md).

## Secret backends

`apiKey` / `apiKeys[]` values must be secret references. Load keeps a plaintext entry with one warning;
using that entry fails. Resolution happens **in memory only** — the vault file keeps the original refs and
`saveVault` never persists resolved values. The secrets store is the default backend; `mt init` generates its master key (see
[Master key](../installation/setup.md#master-key-every-new-installation)).

| Ref | Backend | Code | Config |
|---|---|---|---|
| `secrets:<name>` | Encrypted secrets store (scrypt + AES-256-GCM, pure `node:crypto`) | `packages/core/src/secrets.ts` | `MT_SECRETS_PATH`, `MT_SECRETS_PASSWORD` |
| `vlt:<name>` | [vlt](https://github.com/ladzaretti/vlt-cli) CLI | `packages/plugins/src/vlt.ts` | `MT_VLT`, vlt's own session (`vlt login`) |
| `keepass:<title\|uuid>` | KeePass `.kdbx` (kdbxweb + WASM Argon2) | `packages/plugins/src/keepass.ts` | `MT_KEEPASS_PATH`, `MT_KEEPASS_PASSWORD`, `MT_KEEPASS_KEY_FILE` |

`secrets:` is built into `@mt/core`. The other two are optional backends in the separate
`@mt/plugins` package (`kdbxweb`/`hash-wasm` stay out of the engine) and are plugged into core's
resolver registry when that package is imported. Every mt entry point — the `mt` CLI, `mt serve`,
the MCP server and the single-file binary — imports it, so refs just resolve. Only a program that
uses `@mt/core` directly has to opt in: add `import '@mt/plugins'` once at its entry. An unregistered
ref is never an error at load time: it stays as written and the run fails when the key is actually
used, naming the entry and the ref.

### vlt

`"apiKey": "vlt:openrouter_main"` resolves at load time via `vlt show openrouter_main --stdout`.

- **Binary acquisition** (first match wins): `vlt` on PATH → mt-managed
  `$MT_HOME|~/.mt/bin/vlt` → on-demand auto-install into `~/.mt/bin` (Linux only;
  x64/arm64/386). Install or check with `mt vault vlt-install` / `mt vault vlt-status`.
  The install verifies the binary actually runs; on older glibc (e.g. Ubuntu 20.04,
  glibc 2.31) the prebuilt download fails with a static-build hint — build with
  `CGO_ENABLED=0` in a `golang:1.24` container and copy `bin/vlt`/`bin/vltd` to `~/.mt/bin`.
- **Session model**: vlt is served by the `vltd` daemon; after `vlt login` a session
  stays unlocked for `session_duration` (default 1min, extendable in `~/.vlt.toml`
  `[vault] session_duration`). An expired session fails resolution with a
  "run `vlt login`" hint. `VLT_CONFIG_PATH` overrides the config file location.
- **Opt-out**: `MT_VLT=false` disables resolution entirely (refs pass through as-is).
- **Errors are sanitized**: vlt stdout/stderr may contain secret material and never
  reaches error messages or logs; failures name only the entry and secret.
- The router resolves the same refs with its own sync copy
  (`packages/router/server/utils/vlt.ts`), memoized per secret name so the hot-reload
  poll never forks `vlt` repeatedly; a failed `vlt show` clears the memo entry so the
  next reload re-resolves.

### KeePass

`packages/plugins/src/keepass.ts` reads `.kdbx` files directly (no external binary, no native
addon): `kdbxweb` parses the database, `hash-wasm` supplies Argon2 (WASM inlined as base64, so
the standalone `mt` binary stays self-contained). `keepass://<title>` is accepted as an alias of
`keepass:<title>`.

- **Lookup**: exact UUID, then `Group/Sub/Title` path, then title (case-insensitive fallback).
  Duplicate titles resolve to the first match; use the UUID or a group path to disambiguate.
  `mt vault keepass-list` prints paths and UUIDs.
- **Config**: `MT_KEEPASS_PATH` (default `$MT_HOME|~/.mt/secrets.kdbx`), `MT_KEEPASS_PASSWORD`
  or `MT_KEEPASS_PASSWORD_FILE` (one trailing newline stripped), optional
  `MT_KEEPASS_KEY_FILE`. A key file alone is enough. Missing credentials are a clear error;
  the core resolver never prompts (pipelines may run without a TTY). The CLI commands prompt
  with hidden input when a TTY is attached.
- **Caching**: an opened database is memoized per process by path + mtime + size + credential
  fingerprint; edits to the file reload it. Decrypted entries never leave the resolver.
- **Provisioning**:

  ```bash
  export MT_KEEPASS_PASSWORD='…'          # CI only; interactive commands prompt
  mt vault keepass-init                    # empty db, mode 0600
  mt vault keepass-add OpenRouter-Key --secret "$OPENROUTER_KEY" --group LLM/API
  mt vault add or --provider openrouter --api-key keepass:OpenRouter-Key
  ```

  KeePassXC can edit the same file; AES-KDF (KDBX 3.1) and Argon2 (KDBX 4) databases are supported.
- **Opt-out**: `MT_KEEPASS=false` disables resolution entirely (refs pass through as-is).
- **Errors are sanitized**: a wrong password, missing file or missing entry names the path/entry
  and never includes the master password or a secret value.
- **Router**: `packages/router/server/utils/keepass.ts` is a standalone duplicate. Loading is
  async (WebCrypto), so a changed vault with `keepass:` refs triggers a background refresh and
  keeps serving the previous result until it completes; `startRouter()` awaits the first load.
  Database mtime is part of the hot-reload signature.

### Secrets store

`packages/core/src/secrets.ts` (implementation in `packages/core/src/secrets/`) reads a small JSON
file encrypted with AES-256-GCM — no dependency,
no native addon, no external binary; `node:crypto` only. `secrets://<name>` is accepted as an alias of
`secrets:<name>`.

- **Terminology**: *master password* unlocks the store; *encryption key* (`kid`) is the 256-bit cipher
  key that seals secrets; *secret* is the stored value (API key, token).
- **Format v3 (keyring, envelope encryption)**: the file holds
  `{ version: 3, kdf: "scrypt", n, r, p, salt, iv, tag, ciphertext, secrets }`. `ciphertext` is the
  keyring - `{ "keys": { "<kid>": { "key": <base64 32 bytes>, "createdAt", "status": "active"|"retired",
  "note"? } } }` - sealed under `scryptSync(masterPassword, salt, 32, { N: 16384, r: 8, p: 1,
  maxmem: 64MiB })` with AES-256-GCM, a random 12-byte IV and AAD `mt-secrets-v3-keyring`.
  `secrets` maps `<name>` to `{ kid, iv, tag, ciphertext, createdAt, rotatedAt? }`; each secret's
  ciphertext is `{ secret, username?, url?, notes? }` sealed with the encryption key `kid`, its own
  random IV and AAD `mt-secrets-v3-secret:<kid>:<name>` (so entries cannot be swapped between names
  or keys). Entry names, `kid`s and timestamps are plaintext; values, usernames, URLs, notes and key
  material are not. KDF parameters are validated against the fixed values before deriving a key.
  Writes are atomic (temp-then-rename), mode 0600, fresh keyring salt/IV per write. Exactly one key
  is `active`; a new store gets a generated key `k1`. v1 stores are not supported (re-create); v2
  stores are refused too - the rename changed the AAD strings, so run `mt vault secrets-init` and add
  their secrets again.
- **Threat model**: the keyring limits the blast radius of a single leaked encryption key and lets you
  rotate or retire keys (`secrets-keyring rotate --reencrypt`). It does NOT protect a store opened with
  the public built-in default password: anyone with the file can unlock the keyring. Set a private
  master password (`secrets-rekey`) first. `secrets-rekey` re-wraps the keyring under the new password; if
  the file was ever exposed under the default password, also run
  `secrets-keyring rotate --reencrypt` and remove the old key to replace the key material itself.
- **Config**: `MT_SECRETS_PATH` (default `$MT_HOME|~/.mt/secrets.json`, outside any repo and
  covered by the `*.secrets.json` ignore pattern), `MT_SECRETS_PASSWORD` or `MT_SECRETS_PASSWORD_FILE`
  (one trailing newline stripped). An explicitly empty password is an error. The core resolver
  never prompts.
- **Master key resolution order** (first hit wins): `MT_SECRETS_PASSWORD` > `MT_SECRETS_PASSWORD_FILE` >
  project `<root>/.mt/master.key` > user `$MT_HOME|~/.mt/master.key` > built-in default (warns).
  `<root>` is `MT_PROJECT_ROOT`, else the project passed to `loadVault`, else the cwd. A key file
  holds one line (random 256-bit, base64url or hex) used as the master password string; a file
  readable by group/others only produces a warning. `mt init` generates the project key;
  `mt vault master-key generate [--user] [--rekey]` does it for existing installs. The router
  (`packages/router/server/utils/secrets.ts`) uses the same order.
- **Built-in default password (fallback only)**: when no env password and no master key file is
  found, the public `DEFAULT_SECRET_PASSWORD` is used so an unconfigured, pre-existing setup keeps
  working. That password is public: the store is only **obfuscated, not protected**. The first use
  per process emits `console.warn` suggesting `mt vault master-key generate --rekey`. New
  installations should not rely on it: `mt init` creates a private master key. A store sealed under
  the default cannot be opened once another source takes over - run
  `mt vault master-key generate --rekey` (or `mt vault secrets-rekey`) first.
- **Provisioning**:

  ```bash
  mt vault add or --provider openrouter --api-key "$OPENROUTER_KEY"   # -> secrets:or in the vault
  # or explicitly:
  export MT_SECRETS_PASSWORD='…'               # protects the store; set before the first add
  mt vault secrets-add OpenRouter-Key --secret "$OPENROUTER_KEY"
  mt vault add or --provider openrouter --api-key secrets:OpenRouter-Key
  ```

- **Caching**: the decrypted store is memoized per process by path + mtime + size + a SHA-256
  fingerprint of the password; concurrent loads share one promise and failed loads are not cached.
  The cache is cleared after writes.
- **Opt-out**: `MT_SECRETS=false` disables resolution entirely (refs pass through as-is).
- **Errors are sanitized**: a wrong password, tampered ciphertext or malformed JSON produces one
  error naming the path only — never the master password or a secret value.
- **Router**: `packages/router/server/utils/secrets.ts` is a standalone **sync** duplicate
  (readFileSync/statSync/scryptSync), so `secrets:` refs resolve directly in the sync hot-reload
  reader — no background refresh needed. Store mtime is part of the hot-reload signature.
