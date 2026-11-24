# Core — retry, caching, vault backends

> Part of [the core steering doc](../core.md).

## Retry & Error Policy

```typescript
type RetryStrategy = 'fixed' | 'linear' | 'exp';
interface RetryPolicy {
  max: number; backoffMs: number; strategy: RetryStrategy; maxBackoffMs?: number; // cap, default 60_000
}
type ErrorPolicy = 'fail-run' | 'skip-item' | 'dead-letter';
```

Merge order (highest wins): **tool step > pipeline > global (`mt.json`)**.

`withRetry` also reads a duck-typed error contract (`RetryableError` in `engine/retry.ts`), so core
stays free of any `@mt/tools` import:

- `error.retryable === false` → fatal: rethrown on the spot, no further attempt, no `onRetry`
  callback, no backoff. Anything else (including a plain `Error`) keeps retrying.
- `error.retryAfterMs` > 0 on a retryable error replaces the computed backoff — a `Retry-After`
  header is a server instruction, not a hint.
- Every wait (computed backoff or `retryAfterMs`) is clamped to `maxBackoffMs`
  (`DEFAULT_MAX_BACKOFF_MS` = 60s when unset), so `exp` cannot run away on a large `backoffMs`.

Tools opt in by throwing errors carrying those fields (contract documented on `Tool.invoke` in
`types.ts`); `LlmError.retryable` and `LlmRateLimitError.retryAfterMs` in `@mt/tools` are the
existing shapes, so a dead key (402) or an oversize prompt now fails fast instead of waiting
1s + 2s + 4s per item.

`dead-letter` writes the offending envelope + error to `.mt/runs/<id>/dead-letter.jsonl`.
`skip-item` and `dead-letter` drop the item and keep the run going (it ends `done`); `fail-run`
rejects the tool's promise, which aborts the step stream — the item is **not** silently dropped, and
the run ends `failed`.

## Caching

When `tool.cacheable === true`, output is memoised by `hash(toolName + version + input + relevantContext)` at `.mt/cache/<hash>.json`. Replay reads the cached envelope and skips invocation. Cache is project-scoped and never required for correctness — it is a performance optimization only.

## Vault

`vault.ts`: gitignored store of LLM endpoints/keys (`~/.mt/vault.json`, then `<dir>/.mt/vault.json` from the git top-level down to the run root — nearer wins — or only `MT_VAULT`).
`loadVault` (rejects plaintext `apiKey`/`apiKeys[]`), `isSecretRef`/`findPlaintextKeys`, `maskVault` (refs stay visible), `parseVaultRef`/`resolveVaultRef` (`vault://entry/model`, `@vault/entry/model`), atomic 0600 `saveVault`.
`loadGlobalContext` attaches it as non-enumerable `GlobalContext.vault` - never serialized. Details: [../guiding/vault.md](../../guiding/vault.md).

### `vlt.ts` — vlt secret backend

Vault `apiKey`/`apiKeys[]` values of the form `vlt:<name>` are refs into
[vlt](https://github.com/ladzaretti/vlt-cli), resolved in memory at `loadVault` time
(never written back). `findVlt()` locates the binary (PATH, then `$MT_HOME|~/.mt/bin`,
memoized), `getVltSecret()` shells out via `execFile` (arg array, sanitized errors —
process output never leaks), `installVlt()` downloads the latest Linux release
(tar.gz/zip, stdlib-only extraction) into `~/.mt/bin`, `resolveVltValue()` passes
non-refs through, auto-installs once on a missing binary, and honors `MT_VLT=false`.

### `keepass.ts` — KeePass secret backend

Vault `apiKey`/`apiKeys[]` values of the form `keepass:<title|uuid>` (or
`keepass://…`) are refs into a `.kdbx` database. `kdbxweb` parses the file and
`hash-wasm` supplies Argon2 (WASM embedded in JS; no native addon or external
binary). `getKeepassSecret()` matches UUID, then `Group/Title` path, then title;
`listKeepassEntries()` returns metadata without passwords. The database is
memoized per process by path + mtime + size + credential fingerprint.
`createKeepassDatabase()` / `addKeepassSecret()` provision databases atomically
(mode 0600); `resolveKeepassValue()` honors `MT_KEEPASS=false`. Config:
`MT_KEEPASS_PATH` (default `$MT_HOME|~/.mt/secrets.kdbx`), `MT_KEEPASS_PASSWORD` /
`MT_KEEPASS_PASSWORD_FILE`, `MT_KEEPASS_KEY_FILE`. Errors name the path/entry only.

### `embed.ts` — embedded store secret backend

Vault `apiKey`/`apiKeys[]` values of the form `embed:<name>` (or `embed://…`) are refs into a
small JSON file encrypted with AES-256-GCM (scrypt KDF, AAD `mt-embed-v1`) — pure `node:crypto`,
no dependency/native addon/external binary. `getEmbedSecret()` reads by name,
`listEmbedEntries()` returns metadata without secrets. The decrypted store is memoized per
process by path + mtime + size + password fingerprint. `createEmbedStore()` / `setEmbedSecret()`
provision stores atomically (mode 0600); `resolveEmbedValue()` honors `MT_EMBED=false`.
Store format **v2** (keyring): the master password (scrypt) unlocks a keyring of named 256-bit
*encryption keys* (`kid`, status `active|retired`); each secret is AES-256-GCM-sealed under its own
`kid` (AAD `mt-embed-v2-secret:<kid>:<name>`), and `getEmbedSecret`/`resolveEmbedValue` pick the
entry's key transparently. Keyring API: `generateEmbedKey`, `addEmbedKey` (+ `parseSuppliedEmbedKey`:
64 hex / 32-byte base64 / >=12-char passphrase via scrypt), `listEmbedKeys`, `useEmbedKey`,
`retireEmbedKey`, `removeEmbedKey({ force })`, `rotateEmbedKeys({ reencrypt })`; `setEmbedSecret`
takes `kid`; `rotateEmbedSecret` replaces a value under the active key (`rotatedAt`);
`rekeyEmbedStore` changes the master password (re-wraps the keyring, verified via temp file before the
atomic rename; wrong current password or new == current changes nothing). Terminology is strict:
master password / encryption key (`kid`) / secret. Config:
`MT_EMBED_PATH` (default `$MT_HOME|~/.mt/secrets.embed.json`), `MT_EMBED_PASSWORD` /
`MT_EMBED_PASSWORD_FILE`. Errors name the path/entry only.

Master password resolution (`resolveMasterKey`): `MT_EMBED_PASSWORD` > `MT_EMBED_PASSWORD_FILE` > project `<MT_PROJECT_ROOT|cwd>/.mt/master.key` > user `$MT_HOME|~/.mt/master.key` > `DEFAULT_EMBED_PASSWORD` plus a one-time `console.warn` (obfuscation only; suggests `mt vault master-key generate`). `loadVault` sets `MT_PROJECT_ROOT` to its `projectRoot`. Key files: `generateMasterKey()` (256-bit base64url), `writeMasterKeyFile(path,{force,key})` (atomic, 0600, refuses overwrite without `force`), `masterKeyStatus()`, `masterKeyPaths()`, `masterKeyFileTooOpen()` (warn, never fail). The router duplicate (`packages/router/server/utils/embed.ts`) must keep the same order. The embedded store is the default backend, and `setEmbedSecret` creates the store on first use.

`loadVault` resolves all three ref kinds (`resolveRefs: false` keeps stored refs for
editing); details: [../guiding/vault.md](../../guiding/vault.md).

A vault ref is also a config value: `settings.llm.use` in `mt.json` and env `MT_LLM_USE` expand into
provider/baseUrl/keys/headers/model for the LLM gates ([tools.md](../tools/llm-toolkit.md#llm-toolkit)). The router reads
the same files with its own copy of the reader and turns entries into upstreams
([router.md](../router.md#vault-t118)).
