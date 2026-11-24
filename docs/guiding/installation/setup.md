# Installation — master key, agent skill, configuration

> Part of [the installation guide](../installation.md).

## Master key (every new installation)

The embedded secret store (`embed:<name>` refs) is sealed under a master password. Without one it
falls back to a **public** built-in password, which only obfuscates. So every new installation gets
its own random 256-bit master key.

- **New project:** `mt init` writes `.mt/master.key` (mode 0600), adds `.mt/master.key` and `*.key`
  to `.gitignore`, and prints a reminder. Skip with `mt init --no-master-key`. It is also skipped
  (with a notice) when a key is already configured or an embedded store already exists.
- **Existing or global install:** `mt vault master-key generate --rekey` (project) or
  `mt vault master-key generate --user --rekey` (`~/.mt/master.key`). `--rekey` re-wraps an existing
  store under the new key; without it generate refuses when a store exists. An existing key file is
  never overwritten without `--force`.
- **Inspect:** `mt vault master-key status` (active source: env / env-file / project / user /
  default; never prints the key), `mt vault master-key show-path`.
- **Resolution order:** `MT_EMBED_PASSWORD` > `MT_EMBED_PASSWORD_FILE` > `<root>/.mt/master.key` >
  `~/.mt/master.key` > built-in default (warns).
- **Back it up.** Losing the file makes embedded secrets unrecoverable. It is gitignored; never commit it.
- **CI / Docker:** do not bake a key into an image. Mount a secret and point
  `MT_EMBED_PASSWORD_FILE=/run/secrets/mt_master_key` at it (or generate one at container start with
  `mt vault master-key generate --user`, on a persistent volume).
- **Install script and Docker image:** `install.sh --user-master-key` and the image's entrypoint both
  generate a key on first use instead of shipping the default (details in [Docker](docker.md)).

## Teach your agent: `mt skill --install`

The binary embeds an agent skill (`docs/SKILL.md`) that explains project layout, the DSL, CLI, secrets and
common errors to any coding agent.

```bash
mt skill --install                    # .agent/skills/mt/SKILL.md in the current project
mt skill --install --target claude    # .claude/skills/mt/SKILL.md (also: codex, opencode, agents)
mt skill > path/SKILL.md              # or redirect stdout
mt skill --out ./SKILL.md --force     # explicit file, overwrite
mt skill --path                       # embedded skill-version
```

Re-run with `--force` after upgrading `mt`.

## Configuration & secrets

| What | Where | Notes |
|---|---|---|
| project config | `mt.json` (cwd) | `secrets.envFile` → `.env` (gitignored) |
| API keys | `OPENROUTER_API_KEYS` | comma-separated key pool |
| router endpoint | `MT_ROUTER_URL` | default `http://localhost:7777` |
| vault | `~/.mt/vault.json`, `<root>/.mt/vault.json` | refs `@vault/entry/model` in `llm.use` |
| logging | `MT_LOG_LEVEL`, `MT_DEBUG` | per-run CLI logs |
| run state | `.mt/` in the project root | `runs/`, `cache/`, `worktrees/`, `mt.sqlite` |

Secret refs also resolve through `vlt:` / `keepass:` / `embed:` (see [steering/tech.md](../../steering/tech.md#environment-variables)).
Never log key material; vault files are gitignored.
