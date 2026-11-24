# Vault

Gitignored store for sensitive LLM endpoint data (URLs, API keys, headers). Implemented in
`packages/core/src/vault.ts`; exposed as `GlobalContext.vault`.

## Sections

- [usage](vault/usage.md) — format, `mt vault` CLI, precedence, refs
- [backends](vault/backends.md) — vlt, KeePass, embedded store (embed)
- [security](vault/security.md) — security model and caveats, router, using a vault entry (`llm.use`)
