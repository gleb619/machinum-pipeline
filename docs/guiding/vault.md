# Vault

Gitignored store for sensitive LLM endpoint data (URLs, API keys, headers). Implemented in
`packages/core/src/vault.ts`; exposed as `GlobalContext.vault`. The `embed:` secret backend is part
of core; the optional `vlt:` and `keepass:` backends live in `packages/plugins/` and register
themselves into core's resolver registry when `@mt/plugins` is imported.

## Sections

- [usage](vault/usage.md) — format, `mt vault` CLI, precedence, refs
- [backends](vault/backends.md) — vlt, KeePass, embedded store (embed)
- [security](vault/security.md) — security model and caveats, router, using a vault entry (`llm.use`)
