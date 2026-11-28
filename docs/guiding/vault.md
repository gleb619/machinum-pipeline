# Vault

Gitignored store for sensitive LLM endpoint data (URLs, API keys, headers). Implemented in
`packages/core/src/vault.ts`; exposed as `GlobalContext.vault`. The `secrets:` secret backend is part
of core; the optional `vlt:` and `keepass:` backends live in `packages/plugins/` and register
themselves into core's resolver registry when `@mt/plugins` is imported.

## Sections

- [usage](vault/usage.md) — format, `mt vault` CLI, precedence, refs
- [backends](vault/backends.md) — vlt, KeePass, secrets store
- [security](vault/security.md) — security model and caveats, router, using a vault entry (`llm.use`)

## Breaking rename (T229, skill 1.52.0)

The built-in secret backend was renamed to `secrets`, and the rename is a clean break: every old
spelling is dead — a ref with the previous prefix is passed through as a literal string and fails
when the key is used, the old env vars are ignored, and an old store fails to open. Migrate by
switching to the new vocabulary:

- Ref: `secrets:<name>` (`secrets://<name>` accepted as an alias).
- Env: `MT_SECRETS_PATH`, `MT_SECRETS_PASSWORD`, `MT_SECRETS_PASSWORD_FILE`, `MT_SECRETS=false`.
- Files: store `~/.mt/secrets.json` (default); vault files `*.secrets.json` (e.g.
  `vault.secrets.json`), both gitignored.
- CLI: `mt vault secrets-init` / `secrets-add` / `secrets-list` / `secrets-status` / `secrets-rekey`
  / `secrets-rotate` / `secrets-keyring …`.
- Store format v3: opening an older store reports `"version" must be 3`, because the AES-GCM AAD
  strings changed with the name. Its secrets cannot be decrypted, so run `mt vault secrets-init`
  and add them again.

The old spellings are recorded in `docs/plans/T229-*.md` — grep that file, not the code, while
migrating.
