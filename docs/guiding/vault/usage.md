# Vault — format, CLI, precedence, refs

> Part of [the vault guide](../vault.md).

## Format

See [vault.example.json](../../vault.example.json) (fake values). `{ "version": 1, "entries": { "<name>": VaultEntry } }`.
`VaultEntry`: `provider` (`ollama|openrouter|openai|anthropic|custom|router`), optional `baseUrl`,
`apiKey`, `apiKeys[]`, `headers{}`, `models[]`, `defaultModel`, `notes`. Entry names contain no `/`.

**No plaintext keys.** `apiKey` / `apiKeys[]` must be refs (`secrets:<name>`, `vlt:<name>`, `keepass:<title>`).
A run's load keeps a plaintext entry and reports one warning. Using that entry fails; `mt vault list/show`
and `saveVault`/`addEntry` reject it. Every error names the entry and never the value.

## CLI (`mt vault`)

`mt vault` lives in `packages/cli/src/commands/vault.ts` and imports `@mt/core` only.

| Command | Effect |
|---|---|
| `mt vault list` | One line per entry: name, provider, base URL, model count |
| `mt vault show <name>` | The entry as JSON — secrets masked |
| `mt vault show <name> --reveal` | The entry as JSON — secrets unmasked |
| `mt vault add <name> [flags]` | Adds an entry to the project vault. A plaintext `--api-key` / `--api-keys` (flag or hidden prompt) is stored in the secrets store as `secrets:<name>` (`<name>-1`, `<name>-2`, … for a pool); only the ref is written to the vault file. An existing different stored secret needs `--force` |
| `mt vault rm <name>` | Removes the entry (project vault first, then the user vault) |
| `mt vault path` | The resolved vault paths and whether they exist |
| `mt vault init` | Creates an empty `{ "version": 1, "entries": {} }` vault file |
| `mt vault vlt-install` | Downloads the vlt binary into `~/.mt/bin` (prints path + version) |
| `mt vault vlt-status` | vlt binary location, version and session state (no secrets printed) |
| `mt vault keepass-init` | Creates an empty KeePass database (mode 0600) at `--path`/`MT_KEEPASS_PATH` |
| `mt vault keepass-add <title>` | Adds or updates a KeePass entry (`--secret`, `--username`, `--group`) |
| `mt vault keepass-list` | Entry titles, group paths and UUIDs — never passwords |
| `mt vault keepass-status` | Database path, existence, credential config and unlock state |
| `mt vault secrets-init` / `secrets-add <name>` / `secrets-list` / `secrets-status` | Secrets store management; master key resolution and the default-password fallback: see below |
| `mt vault master-key generate [--user] [--path <file>] [--force] [--rekey]` | Creates a random 256-bit master key file (mode 0600, atomic): project `.mt/master.key`, or `~/.mt/master.key` with `--user`. Never overwrites an existing file without `--force`; refuses when a store exists unless `--rekey` (re-wraps the store under the new key, rolled back on failure) or `--force` (store becomes unreadable). Never prints the key |
| `mt vault master-key status` / `show-path` | Active source (`env` / `env-file` / `project` / `user` / `default`), path, file mode; both candidate locations. Never prints the key |
| `mt vault secrets-init` | Creates an empty encrypted secrets store (mode 0600) at `--path`/`MT_SECRETS_PATH` |
| `mt vault secrets-add <name>` | Adds or updates a secrets-store secret (`--secret`, `--username`, `--notes`, `--force`) |
| `mt vault secrets-list` | Entry names and usernames — never secrets |
| `mt vault secrets-status` | Store path, existence, credential config, unlock state, encryption key count and active `kid` |
| `mt vault secrets-rekey` | Changes the **master password** (default -> custom, or custom -> custom). Current password: `MT_SECRETS_PASSWORD(_FILE)` or the built-in default. New password: `--new-password-file <file>`, `MT_SECRETS_NEW_PASSWORD` / `MT_SECRETS_NEW_PASSWORD_FILE`, or a hidden TTY prompt with confirmation - never a CLI value. Wrong current password changes nothing; new == current is refused |
| `mt vault secrets-rotate <name>` | Replaces the **value** of an existing secret and re-seals it under the active encryption key; the `secrets:<name>` ref stays valid. Value: `--value-file <file>`, stdin or hidden prompt - never a CLI value. Missing name: error pointing at `mt vault add`/`secrets-add`. Stamps `rotatedAt` |
| `mt vault secrets-keyring generate [--kid <kid>] [--note <t>] [--no-activate]` | Generates a random 256-bit **encryption key** and makes it active (unless `--no-activate`) |
| `mt vault secrets-keyring add --kid <kid> [--enc-key-file <file>]` | Adds a supplied encryption key (file, stdin or hidden prompt). Accepted: 64 hex chars, base64 of exactly 32 bytes, or a passphrase of at least 12 chars stretched with scrypt (salt `mt-secrets-v3-supplied-key:<kid>`); anything shorter is rejected |
| `mt vault secrets-keyring list` | `kid`, status (`active`/`retired`), created, note, secret count - never key material |
| `mt vault secrets-keyring use <kid>` / `retire <kid>` | `use`: active key for NEW secrets (previous active becomes retired). `retire`: still decrypts, never used for new secrets; the active key cannot be retired |
| `mt vault secrets-keyring rm <kid> [--force]` | Removes a key; refused while any secret still uses it unless `--force` (those secrets then become undecryptable); the active key is never removed |
| `mt vault secrets-keyring rotate [--kid <kid>] [--reencrypt]` | Generates and activates a new key; `--reencrypt` re-seals every secret under it, otherwise old secrets stay readable under their old `kid` |
| `mt vault secrets-add <name> --kid <kid>` | Stores the secret under a chosen encryption key (default: the active one) |

`add` flags: `--provider` (`ollama|openrouter|openai|anthropic|custom|router`), `--base-url`,
`--api-key`, `--api-keys k1,k2`, `--models a,b`, `--default-model`, `--notes`. Missing flags are
prompted for on a TTY (the API key prompt hides the keystrokes); without a TTY the flag is required.
`--force` overwrites an existing entry, `--user` targets `~/.mt/vault.json` instead of
`<project>/.mt/vault.json`. Entry names may not contain `/`.

KeePass flags: `--path <file>` (database), `--key-file <file>`, `--secret <value>` (entry password,
never logged), `--username <name>`, `--group <path>`. The master password is read from
`MT_KEEPASS_PASSWORD` / `MT_KEEPASS_PASSWORD_FILE`; `keepass-init` / `keepass-add` / `keepass-list`
prompt for it with hidden input when a TTY is attached and no credential is configured.

Secrets-store flags: `--path <file>` (store), `--secret <value>` (never logged), `--username <name>`,
`--notes <text>`, `--force` (overwrite an existing entry). The master password is read from
`MT_SECRETS_PASSWORD` / `MT_SECRETS_PASSWORD_FILE`; `secrets-init` / `secrets-add` / `secrets-list` prompt for
it with hidden input when a TTY is attached and no credential is configured.

Secrets are masked in every output (`sk-…1234`) unless `--reveal` is given. Vault-entry writes go
through `saveVault`: atomic (temp-then-rename), file mode 0600. KeePass and secrets stores use their
own atomic 0600 writers.

`mt vault init` and `mt init` both keep `.gitignore` covered — `.mt/`, `vault.json`, `*.vault.json`,
`.mt/vault*`, `*.kdbx` and `*.secrets.json` are appended only when missing, so running either twice
changes nothing.

## Precedence

1. `MT_VAULT=<path>` set: only that file.
2. Otherwise, in load order (later overrides earlier):
   1. user `~/.mt/vault.json` (`$MT_HOME/vault.json` when `MT_HOME` set);
   2. `<dir>/.mt/vault.json` for the git top-level down to the run root (`process.cwd()`), so a
      nearer directory wins over a farther one. `mt run` roots the project at the pipeline's own
      directory: a repository-level vault is found from `samples/<name>/`, while
      `<sample>/.mt/vault.json` overrides it.

   Project entries override user entries by name (whole entry, no field merge).

Missing file = empty vault. Malformed JSON / bad entry = error naming file + entry, never the secret.

## Refs

`vault://<entry>[/<model>]` or `@vault/<entry>[/<model>]`. Model may contain `:` and `/`
(`vault://my-openrouter/openai/gpt-4o-mini`). Model defaults to `defaultModel`; if the entry lists
`models`, anything else is an error. See [Using a vault entry](security.md#using-a-vault-entry-llmuse).
