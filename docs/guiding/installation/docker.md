# Installation — Docker and gotchas

> Part of [the installation guide](../installation.md).

## Docker

Image: `ghcr.io/gleb619/machinum-pipeline:<X.Y.Z | X.Y | latest>` (linux/amd64 + arm64, Debian slim,
non-root user `mt` uid 1000, `WORKDIR /work`, `MT_HOME=/home/mt/.mt`). Built by the
[`Dockerfile`](../../../Dockerfile) from the **released binary** (sha256-verified), not from npm: the
artifact is a Bun binary, and the `mt` npm name is unscoped, which GitHub Packages' npm registry does not accept.
Inside the container the name is plain `mt` (no `/usr/bin/mt` clash). No HEALTHCHECK: it is a CLI.
The release is published by `.github/workflows/release.yml` on a `vX.Y.Z` tag (the package may need to be
made public once in the GitHub package settings).

```bash
sh install.sh --docker --yes        # installs a wrapper `mt` in ~/.local/bin
mt run ./pipelines/p.ts             # == docker run --rm -it --user $(id -u):$(id -g) -v $PWD:/work -w /work -v ~/.mt:/home/mt/.mt ... image run ./pipelines/p.ts

# or by hand
docker run --rm -v "$PWD":/work -v "$HOME/.mt":/home/mt/.mt ghcr.io/gleb619/machinum-pipeline:latest run ./pipelines/p.ts
```

What to mount:

| Mount | Why |
|---|---|
| `$PWD` -> `/work` | project: `mt.json`, `pipelines/`, `.mt/` run state |
| `~/.mt` -> `/home/mt/.mt` | `master.key`, embedded secret store (`secrets.embed.json`), user vault. Without it every `--rm` container forgets its key and its secrets |

Env passed by the wrapper: `OPENROUTER_API_KEYS`, `MT_OLLAMA_URL`, `MT_ROUTER_URL`, `MT_LOG_LEVEL`, `MT_DEBUG`,
`MT_EMBED_PASSWORD`. Extra flags: `MT_DOCKER_ARGS="-p 3000:3000"` (for `mt serve`), `MT_IMAGE` overrides the image.
`localhost` inside the container is the container: point `MT_OLLAMA_URL` at the host/GPU address.

**Master key in Docker.** Never bake a key into an image or commit it.

- *First run (default):* the entrypoint (`mt-entrypoint`) generates `/home/mt/.mt/master.key` (mode 0600) when no key
  source exists (no `MT_EMBED_PASSWORD(_FILE)`, no `$MT_HOME/master.key`, no `<project>/.mt/master.key`). It prints
  only the path. It skips `--help`, `--version`, `skill`, `init` and `vault master-key ...`, and `MT_NO_AUTO_KEY=1` disables it.
  This only helps if `/home/mt/.mt` **persists** (host dir or named volume `-v mt-home:/home/mt/.mt`).
- *CI / orchestrators:* mount a secret and point at it, no key file is created:
  `docker run -v ./mt_master_key:/run/secrets/mt_master_key:ro -e MT_EMBED_PASSWORD_FILE=/run/secrets/mt_master_key ...`
  (compose: `secrets:` + the same env var; GitHub Actions: write the secret to a file, never echo it).
- *Back it up:* lose `master.key` (or the secret) and `embed:` secrets are gone. `docker run --rm -v ~/.mt:/home/mt/.mt ... vault master-key status` shows the active source without printing the key.

Build the image yourself:

```bash
docker build --build-arg MT_VERSION=0.1.0 -t mt .                      # from the GitHub release
pnpm build:bin && docker build --build-arg MT_SOURCE=local -t mt .     # from packages/mt/dist/bin/mt (BuildKit)
```

**Admin UI with live reload (`docker-compose.yml`).** The default `docker compose up` service is
the dev stack, not the binary: `Dockerfile.dev` provides Node + pnpm 9.15.0, and the repo is
bind-mounted at `/app`. The served project is the in-repo sample, `MT_PROJECT_ROOT=/app/samples/sample2-practical`
(no separate `/work` mount, so pnpm workspace symlinks and `../../books` resolve as on the host).
Nitro (`packages/webui/server`, port 3000 inside the container) and Vite (`packages/components`,
port 5173) run together. Open either
<http://127.0.0.1:7820/mt/> (direct) or <http://127.0.0.1:7821/mt/> (tunnelstack Caddy gateway →
`projects/mt/mt_gateway.py`). The gateway prefixes Vite's root-absolute module URLs (`/src`,
`/@vite`, `/@fs`, `/node_modules`, `/@id`, `/api`) with `/mt` and strips it again upstream; Vite
itself keeps `base: '/'`, so the same server works with and without the prefix. HMR uses
`MT_UI_HMR_PATH=/mt/` and is tunnelled over the gateway WebSocket. UI edits hot-reload through
Vite, API edits reload through Nitro, and `mt.json`/pipeline edits are read per request. Dependencies live in the
`mt-node-modules` volume, so the host `node_modules` is never touched; the entrypoint runs `pnpm install` when
`pnpm-lock.yaml`/manifests change and builds all workspace packages on start (turbo-cached). Changes
inside `packages/core`, `packages/plugins`, `packages/router` need `docker compose restart mt-web`;
dependency changes need `docker compose up --build mt-web`. The service intentionally has **no
`MT_SERVE_TOKEN`**: the browser UI cannot send one, and the port is bound to loopback only.

**HMR behind a tunnel (dev only).** If the gateway does not forward WebSocket upgrades (Cloudflare
tunnels without WS support, HTTP-only proxies), the browser console shows
`WebSocket connection to 'wss://…/mt/?token=…' failed` and `[vite] failed to connect to websocket`.
These errors are harmless in development: the page keeps working, only hot reload is lost, and the
production binary has no HMR client at all. Disable HMR or point it at the public endpoint when
starting the stack:

```bash
MT_UI_HMR=off docker compose up -d mt-web
MT_UI_HMR_CLIENT_PORT=443 MT_UI_HMR_PROTOCOL=wss docker compose up -d mt-web
```

`MT_UI_HMR=off` disables the HMR server and client, while `MT_UI_HMR_CLIENT_PORT` /
`MT_UI_HMR_PROTOCOL` (`ws` \| `wss`) make the client dial the tunnel's public port/protocol. They
compose with `MT_UI_HMR_PATH=/mt/` and are read only by `packages/components/vite.config.ts` in
`vite` serve mode; `vite build` ignores all of them.

The single-binary production image is still available under the `prod` profile:

```bash
docker compose --profile prod up -d mt-prod     # http://127.0.0.1:7822
```

The production binary serves the embedded UI from `/` and is **not** mounted behind `/mt`
(`mt serve` has no path-prefix support); use it directly on its own port. Port `7821` belongs to the
tunnelstack gateway, so the profile defaults to `7822` (`MT_PROD_PORT` overrides).

**The agent is on by default in the dev stack.** `mt-web` sets `MT_AGENT_WEB=1`, which opens
`/api/agent/*` on the admin server (`MT_AGENT_WEB=0` closes it again), and its entrypoint seeds the
`agent` vault entry once — provider `ollama`, default model `deepseek-v4.1-flash:cloud`, **no key**
(ollama needs none). The endpoint comes from `MT_OLLAMA_URL`, which the compose file points at the
host's ollama (`http://host.docker.internal:11434/v1`, `extra_hosts: host-gateway`); point it at a GPU
server instead:

```bash
MT_OLLAMA_URL=http://<gpu-host>:<port>/v1 docker compose up -d
```

The dev image installs the optional `@mariozechner/pi-*` packages (pnpm) and runs the Node CLI, so
both the web API and the CLI path work in the container:

```bash
docker compose exec mt-web node packages/cli/dist/index.js agent -p "which pipelines are declared?"
```

The seeded entry lives in the user vault (`~/.mt` inside the container, the `mt-home` volume): it
survives restarts and never lands in the bind-mounted project. An entry you create yourself is never
overwritten.

The **prod image does not run the agent.** Its single-file Bun binary cannot load the optional Pi
packages: the compiled-binary module resolver ignores package.json `exports`, which every modern
dependency chain uses. `mt-prod` therefore leaves `MT_AGENT_WEB` unset; use the dev stack (or a Node
install of `mt`) when you need the agent. The `MT_OLLAMA_*` variables on `mt-prod` still serve the
ollama tools.

**Dev services for pipelines** are a separate topic: the `dockerComposeEmitter` tool
(`packages/tools/src/core/docker-compose.ts`) writes a `docker-compose.yml` with presets for
`ollama`, `qdrant`, `lightrag` (the `lightrag` image is a placeholder — pin a real one first).

## Gotchas

| Symptom | Cause | Fix |
|---|---|---|
| `mt` prints tape usage | you ran `/usr/bin/mt` | use `mt-cli` |
| `mt-cli: binary not found` | never built, or repo moved | `pnpm build:bin`; or set `MT_CLI_BIN` |
| binary behaves like an old version | stale binary | rebuild: `pnpm build:bin` |
| `mt-cli` not found in a new terminal | `~/.local/bin` not on PATH | add to `~/.profile` / `~/.bashrc` |
| `GLIBC_2.x not found` | ancient distro / Alpine | use the musl target |
| `install.sh`: could not determine the latest release | no release published / rate limited | `--version <v>` or `--from-source` |
| `docker pull` denied | ghcr package still private | make it public in package settings, or `docker login ghcr.io` |
| secrets vanish between `docker run`s | `~/.mt` not mounted | mount a volume/dir at `/home/mt/.mt` or use `MT_EMBED_PASSWORD_FILE` |
| `mt serve` port busy | default port taken | `mt serve --port <p>` |
| `mt serve` refuses a non-loopback host | no bearer token | set `MT_SERVE_TOKEN`, `--token-ref <ENV_OR_REF>`, or bind `127.0.0.1` |
| `401 {"error":"Unauthorized"}` from `mt serve` | missing/wrong bearer token | add `Authorization: Bearer <secret>` (health is open) |
| 401 / 429 from the LLM | keys missing or pool exhausted | `OPENROUTER_API_KEYS`, vault refs |
| pipeline fails on a missing package | binary has no `node_modules` | project-local deps must be installed next to the pipeline |
