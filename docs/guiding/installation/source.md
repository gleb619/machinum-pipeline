# Installation — prerequisites and source paths

> Part of [the installation guide](../installation.md).

## What you install

One artifact: the **Bun single-file binary** `mt` (`packages/mt/dist/bin/mt`, ~97 MB). It bundles the
Bun runtime, the CLI, all `@mt/*` packages, and the admin UI with the built-in router gateway
(the router itself is API-only — its panels live in the admin UI) — **no Node, no
`node_modules`, no `dist/` on the target machine**.

```bash
mt init          # scaffold a project (mt.json + .mt/)
mt run ./p.ts    # execute a pipeline
mt resume <id>   # resume a paused/failed run
mt ls runs       # list runs
mt info          # effective config (secrets masked) + .mt state
mt inspect <id>  # run details
mt tool <name>   # invoke a tool standalone (JSON on stdin/stdout)
mt serve         # admin backend (h3 + bun:sqlite + bundled UI)
mt router        # LLM proxy (OpenRouter pool, budgets)
mt vault <sub>   # vault: list|show|add|rm|path|init|vlt-install|vlt-status
mt skill         # print/install the agent skill (SKILL.md)
mt mcp           # MCP server over stdio
```

## Prerequisites

| Tool | Version | Needed for | Notes |
|---|---|---|---|
| git | any | cloning the repo | `git@github.com:gleb619/machinum-pipeline.git` |
| Node.js | ≥ 20 | repo dev, pipelines run as TS | host uses 22.20.0 (nvm) |
| pnpm | 9.15.0 | install + build | pinned in `package.json` (`packageManager`) → `corepack enable` |
| Bun | ≥ 1.2 | **building** the binary only | host 1.3.14; not needed to *run* it |
| glibc | ≥ 2.17 | running the linux-x64 binary | binary links `GLIBC_2.17`; Alpine → musl target |
| docker + compose | any | optional dev services | ollama / qdrant / lightrag for pipelines |
| ollama (or `MT_OLLAMA_URL`) | any | local LLM inference | remote GPU host also works |

## Path 0 — install script (no repo checkout)

[`docs/install.sh`](../../install.sh) installs `mt` three ways. POSIX `sh`, idempotent, **never uses sudo**,
never prints a master key. It prints its plan first and asks to confirm (`--yes` skips; without a
terminal `--yes` is required).

```bash
# read it first, then run it (preferred over piping)
curl -fsSL https://raw.githubusercontent.com/gleb619/machinum-pipeline/main/docs/install.sh -o install.sh
less install.sh && sh install.sh --dry-run
sh install.sh --user-master-key            # released binary -> ~/.local/bin/mt + ~/.mt/master.key

# one-liner (prints the plan, then asks on /dev/tty)
curl -fsSL https://raw.githubusercontent.com/gleb619/machinum-pipeline/main/docs/install.sh | sh -s -- --docker
```

| Flag | Meaning |
|---|---|
| `--no-docker` (default) | download `mt-<target>` from GitHub Releases, verify sha256 against `SHA256SUMS`, install |
| `--docker` | `docker pull ghcr.io/gleb619/machinum-pipeline:<v>` + install a wrapper command that runs it |
| `--from-source` | clone, `corepack` pnpm shim in a temp dir, `pnpm build:bin`, install (needs git, node>=20, corepack, bun) |
| `--version <v>` | release to install (default: latest GitHub release; fails with a hint if none is published) |
| `--prefix <dir>` / `MT_INSTALL_DIR` | install into `<dir>/bin` (default `~/.local/bin`) |
| `--name <n>` | command name; use `--name mt-cli` to dodge Linux's `/usr/bin/mt` (the script warns on collision) |
| `--user-master-key` | run `mt vault master-key generate --user`, unless `MT_SECRETS_PASSWORD(_FILE)` or `~/.mt/master.key` exists |
| `--force`, `--yes`, `--dry-run` | reinstall same version / no prompt / show plan only |
| `--uninstall` | remove the command only (`~/.mt`, vault and `master.key` are never touched) |

Targets: `linux-x64`, `linux-x64-musl` (auto-picked on Alpine), `linux-arm64`, `linux-arm64-musl`,
`darwin-x64`, `darwin-arm64`. Windows: use `--docker` under WSL.

**`curl | sh` caution.** Piping runs whatever the URL serves at that moment. Download, read, then run;
or pin a tag in the URL (`.../v0.1.0/docs/install.sh`). The script itself only fetches release assets
and refuses to install on a checksum mismatch.

**Verify a binary by hand:**

```bash
v=0.1.0; t=linux-x64
curl -fsSLO https://github.com/gleb619/machinum-pipeline/releases/download/v$v/mt-$t
curl -fsSLO https://github.com/gleb619/machinum-pipeline/releases/download/v$v/SHA256SUMS
grep " mt-$t\$" SHA256SUMS | sha256sum -c -        # macOS: shasum -a 256 -c -
```

macOS binaries are not code-signed/notarized. Files fetched with `curl` carry no quarantine flag; if you
download through a browser run `xattr -d com.apple.quarantine mt-darwin-arm64`.

## Path A — build from source (recommended)

```bash
git clone git@github.com:gleb619/machinum-pipeline.git
cd machinum-pipeline
corepack enable          # pnpm 9.15.0 per packageManager
pnpm install
pnpm build:bin           # turbo build (deps) + bun compile -> packages/mt/dist/bin/mt
packages/mt/dist/bin/mt --help
```

- `pnpm build:bin` builds the workspace deps (`core`, `tools`, `waypoint`, `cli`, `router`, `backend`)
  and compiles the binary. `pnpm build` alone builds the packages but **not** the binary.
- Binary path: `packages/mt/dist/bin/mt`. Cross builds: `cd packages/mt && bun scripts/build-bin.ts
  --target bun-linux-x64-musl` (→ `dist/bin/mt-linux-x64-musl`) or `--all` for every target.
- **Rebuild after every source change** (`pnpm build:bin`) — a stale binary silently runs old code.
- `pnpm smoke:bin` = build + 15-step offline smoke test of the binary (init, run, serve, router, detach).

## Path B — run from source, no binary

```bash
pnpm install
pnpm --filter=mt exec tsx src/bin.ts --help
pnpm --filter=mt exec tsx src/bin.ts run ./pipelines/p.ts
```

Needs Node + `tsx` (root devDependency) and the workspace installed. Slower per start than the binary,
but no compile step — use while hacking on the CLI.

### Exposing `mt serve` beyond loopback

Default bind is `localhost` with no token (back-compat). A non-loopback `--host`
(`0.0.0.0`, a LAN IP, a container interface) requires a bearer token; without one `mt serve`
refuses to start and prints the fix hint. The token guards every `/api/*` route except
`GET /api/health`; static UI reads stay open.

```bash
# environment (plaintext value or a secret ref)
export MT_SERVE_TOKEN='<secret>'
mt serve --host 0.0.0.0 --port 7777

# or name an env var / vault ref (never put plaintext in the flag)
mt serve --host 0.0.0.0 --token-ref MY_SERVE_TOKEN
mt serve --host 0.0.0.0 --token-ref secrets:serve-token

curl -H "Authorization: Bearer $MT_SERVE_TOKEN" http://host:7777/api/runs
```

`mt.json` may hold a ref only: `{ "serve": { "tokenRef": "secrets:serve-token" } }`. There is no
plaintext `--token` flag (shell history / `ps` leak). Keep the secret in `.env` (gitignored),
the secrets/vlt/KeePass vault, or an orchestrator secret. Prefer an SSH tunnel
(`ssh -L 7777:127.0.0.1:7777 host`) or a TLS reverse proxy instead of exposing plain HTTP;
`mt serve` does not terminate TLS itself. Detached mode forwards `--token-ref` (never the resolved
secret) to the child process.

### Project sync between two `mt` machines (T203)

`mt serve` exposes a content-addressed sync API; `mt remote sync` uses it to mirror a project
without rsync/git. Both ends must run the same `mt` major.minor and have sync protocol `1`
(`GET /api/health` reports `version` / `syncVersion` when the caller is authenticated).

```jsonc
// mt.json (committed; token stays a ref)
{
  "remote": {
    "url": "http://gpu-box:7777",
    "tokenRef": "env:MT_SERVE_TOKEN",       // or vlt:/keepass:/secrets:
    "projectId": "my-book",                    // optional; default <slug>-<root-hash8>
    "sync": {
      "include": ["pipelines/**", "chapters/**"], // optional: replaces the default source scope
      "exclude": ["tmp/**"],
      "maxFileBytes": 20971520                 // server-enforced per-file cap
    }
  }
}
```

```bash
# push the source scope (pipelines, mt.json, local imports, declared jsonl/md inputs)
mt remote sync --push
mt remote sync --push --dry-run               # print add/update/delete plan only
mt remote sync --push --watch                 # dev loop; 300 ms debounce
mt remote sync --push --prune                 # delete remote files missing locally

# pull a run's outputs and .mt/runs/<id>/ mirror (T204 uses this)
mt remote sync --pull --run <runId>
mt remote sync --pull --force                 # overwrite a both-changed local file
```

- `--url` / `--token-ref` override `mt.json`; the token is resolved from an env var or vault ref,
  never printed or stored in argv by the tool.
- `.env*`, vault/KeePass/secrets stores, `.git/`, `node_modules/`, `dist/` and `.mt/` are excluded on
  both ends. Secrets for the remote come from the remote's own vault/env.
- Writes are atomic; per-file default 20 MB, per-request 64 MB, per-project 500 MB. Delta is by
  SHA-256; re-running after a crash resumes from the new manifest.
- Both-changed files refuse to sync unless `--force` (last successful hashes are in
  `.mt/remote/<projectId>.sync.json`).
- Deferred: `remote.sync.mode: "git"` and `mt remote sync --install` (remote `scripts.install`).

Remote `mt serve` token setup is the section above; expose it through an SSH tunnel or TLS reverse
proxy, never plain HTTP on a public interface.

### Remote run on a shared `mt serve` (T204)

`mt run --remote` uses the same sync API plus the run API. It checks health/capabilities, pushes the
source scope, starts the pipeline under `<serveRoot>/.mt/remote/<projectId>/`, streams SSE back into
the local `DuplexLogger`, and pulls target outputs + `.mt/runs/<runId>/` every 5 seconds and once at
the end. The local mirror keeps `mt ls runs` / `mt inspect` working.

```bash
mt run ./pipelines/translate.ts --remote http://127.0.0.1:7777
mt resume <runId> --remote http://127.0.0.1:7777
```

`--remote` without a URL uses `mt.json remote.url`; `--token-ref` takes the same env/vault refs as
`mt remote sync`. First Ctrl+C pauses the remote run, the second detaches. Exit code mirrors the
remote terminal state (`done`/`paused` = 0, `failed` = 1). One active run per project id is allowed
(second start = `409`). Full guide and the trust warning: [remote-run.md](../remote-run.md).

### Remote browser-translate worker (optional)

The `mt-browser-translate` bin is a Node entry point for the remote browser-translation worker; it is
**not** part of the single-file `mt` binary. Install the `mt` npm package (pre-release; build from source
until it is published), `playwright-core`, and Chrome on the worker, then run
`mt-browser-translate --host 127.0.0.1 --port 8787 --token-file <file>`. Full setup:
[remote-browser-translate.md](../remote-browser-translate.md).
