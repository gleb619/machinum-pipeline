#!/bin/bash
# mt dev entrypoint: run the Nitro API and the Vite UI in one container with live reload.
# - `pnpm install` only when package.json/pnpm-lock.yaml/pnpm-workspace.yaml changed.
# - workspace library packages are built once per start (turbo cache makes this a no-op when unchanged).
# - API edits reload through Nitro; UI edits reload through Vite HMR; sample mt.json is read per request.
set -euo pipefail

cd /app

export MT_PROJECT_ROOT="${MT_PROJECT_ROOT:-/app/samples/sample2-practical}"

stamp_file=/app/node_modules/.mt-dev-install-stamp
wanted_stamp="$(sha256sum package.json pnpm-lock.yaml pnpm-workspace.yaml | sha256sum | cut -d' ' -f1)"

if [ ! -d /app/node_modules ] || [ "$(cat "$stamp_file" 2>/dev/null || true)" != "$wanted_stamp" ]; then
  echo "[mt-dev] installing workspace dependencies"
  pnpm install --frozen-lockfile --config.node-linker=hoisted
  printf '%s\n' "$wanted_stamp" > "$stamp_file"
fi

# The tmpfs shadows over packages/*/node_modules hide the host pnpm links. Re-create the workspace
# package links in the shared root node_modules (the named volume) so `@mt/*` resolves from every
# package without writing anything into the bind-mounted host tree.
node - <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const root = '/app'
for (const dir of fs.readdirSync(path.join(root, 'packages'))) {
  const manifest = path.join(root, 'packages', dir, 'package.json')
  if (!fs.existsSync(manifest)) continue
  const { name } = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  if (!name) continue
  const link = path.join(root, 'node_modules', name)
  fs.mkdirSync(path.dirname(link), { recursive: true })
  try { fs.unlinkSync(link) } catch {}
  fs.symlinkSync(path.join(root, 'packages', dir), link, 'dir')
}
NODE

# Workspace packages are resolved from their built dist/ (package.json exports); samples import
# @mt/core, @mt/tools, @mt/waypoint, @mt/filters, so build all of them. Turbo's cache keeps a
# repeat start cheap. Edits inside these packages need a container restart.
echo "[mt-dev] building workspace packages"
pnpm exec turbo build

# Seed the `agent` vault entry once. The webui agent API is on by default, so this runs
# unless MT_AGENT_WEB=0: provider + endpoint (MT_OLLAMA_URL) + default model, no key.
# shellcheck source=docker/seed-agent-vault.sh
if [ -r /usr/local/bin/mt-seed-agent-vault ]; then
  . /usr/local/bin/mt-seed-agent-vault
  if agent_seed_enabled; then
    seed_agent_vault node /app/packages/cli/dist/index.js
  fi
fi

# Job control gives each server its own process group so SIGTERM reaches the whole tree.
set -m
pnpm --filter @mt/webui dev &
api_pid=$!

# Wait for the API before the first UI request (health is unauthenticated).
for _ in $(seq 1 120); do
  if node -e 'fetch("http://127.0.0.1:3000/api/health").then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null; then
    break
  fi
  sleep 1
done

pnpm --filter @mt/components exec vite --host 0.0.0.0 --port 5173 --strictPort &
ui_pid=$!

cleanup() {
  trap - TERM INT EXIT
  kill -TERM -- "-$api_pid" "-$ui_pid" 2>/dev/null || true
  wait "$api_pid" "$ui_pid" 2>/dev/null || true
}
trap cleanup TERM INT EXIT

echo "[mt-dev] API on :3000, UI on :5173 (published on :7820)"
wait -n "$api_pid" "$ui_pid"
