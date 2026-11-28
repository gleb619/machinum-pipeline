# @mt/plugins

← [Architecture](../guiding/architecture.md)

Path: `packages/plugins/`

Optional vault secret backends. `@mt/core` owns the vault file, the `secrets:` backend and the
resolver registry; this package owns the two external backends and registers them through
`registerSecretResolver()` from `@mt/core` as an **import side effect**
(`packages/plugins/src/index.ts`). Nothing here is imported by `core/` — the dependency points one
way: `plugins/ → core/`.

A process that loads a vault therefore has to `import '@mt/plugins'` once, or its `vlt:` /
`keepass:` refs pass through unresolved and `resolveVaultRef()` fails loudly at use time. The
registered entries: `packages/cli/src/index.ts` (every `mt` command, and `mt mcp` through it),
`packages/mcp/src/server.ts` (standalone `mt-mcp` bin), `packages/webui/server/standalone.ts`
(`mt serve`), `packages/mt/src/index.ts` (library use of the `mt` umbrella). Guarded by
`packages/{cli,mcp,webui,mt}/tests/secret-backends.test.ts` and `packages/mt/tests/assemble.test.ts`.

`MT_VLT=false` / `MT_KEEPASS=false` disable the respective backend; the ref then stays unresolved
in memory (never written back). The router deliberately keeps its own sync copies of all three
backends because it must not depend on any `@mt/*` package
([router.md](router.md#vault-t118)); keep those copies in sync by hand.

## `vlt.ts` — vlt secret backend

Vault `apiKey`/`apiKeys[]` values of the form `vlt:<name>` are refs into
[vlt](https://github.com/ladzaretti/vlt-cli), resolved in memory at `loadVault` time
(never written back). `findVlt()` locates the binary (PATH, then `$MT_HOME|~/.mt/bin`,
memoized), `getVltSecret()` shells out via `execFile` (arg array, sanitized errors —
process output never leaks), `installVlt()` downloads the latest Linux release
(tar.gz/zip, stdlib-only extraction) into `~/.mt/bin`, `resolveVltValue()` passes
non-refs through, auto-installs once on a missing binary, and honors `MT_VLT=false`.

## `keepass.ts` — KeePass secret backend

Vault `apiKey`/`apiKeys[]` values of the form `keepass:<title|uuid>` (or
`keepass://…`) are refs into a `.kdbx` database. `kdbxweb` parses the file and
`hash-wasm` supplies Argon2 (WASM inlined as base64 in JS; no native addon or external
binary, so the standalone `mt` binary stays self-contained). `getKeepassSecret()` matches
UUID, then `Group/Title` path, then title; `listKeepassEntries()` returns metadata without
passwords. The database is memoized per process by path + mtime + size + credential
fingerprint. `createKeepassDatabase()` / `addKeepassSecret()` provision databases atomically
(mode 0600); `resolveKeepassValue()` honors `MT_KEEPASS=false`. Config:
`MT_KEEPASS_PATH` (default `$MT_HOME|~/.mt/secrets.kdbx`), `MT_KEEPASS_PASSWORD` /
`MT_KEEPASS_PASSWORD_FILE`, `MT_KEEPASS_KEY_FILE`. Errors name the path/entry only.

## CLI surface

`mt vault keepass-init|keepass-add|keepass-list|keepass-status|vlt-install|vlt-status`
(`packages/cli/src/commands/vault/`) calls these functions directly, so that command module also
brings the registration with it. User-facing guide:
[vault backends](../guiding/vault/backends.md).

## Tests

`packages/plugins/tests/` — `vlt.test.ts`, `keepass.test.ts`, and `vault-resolvers.test.ts`
(a stubbed `vlt` binary resolved through the real `loadVault` + registry, proving refs never
reach the vault file and that `MT_VLT=false` passes them through).
