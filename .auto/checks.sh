#!/bin/bash
# Backpressure for a CLI-startup change: the CLI must still typecheck, dispatch
# every command, and run real commands against a real sample project.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

echo "== build =="
pnpm --filter @mt/cli build

echo "== typecheck =="
pnpm --filter @mt/cli typecheck

echo "== entry-point dispatch tests =="
(cd packages/cli && npx vitest run tests/index.test.ts --testTimeout=30000)

echo "== real command: info (sample project) =="
(cd samples/sample1-tutorial && node ../../packages/cli/dist/index.js info --json) > /tmp/ar-info.json
python3 -c "import json;d=json.load(open('/tmp/ar-info.json'));assert d['project']['name']=='sample1-tutorial', d;print('info ok')"

echo "== real command: tools list =="
node packages/cli/dist/index.js tools list --json > /tmp/ar-tools.json
python3 -c "import json;d=json.load(open('/tmp/ar-tools.json'));assert d['tools'], d;print('tools ok', len(d['tools']))"

echo "== symlink invocation (bin shim) =="
tmp=$(mktemp -d)
ln -s "$PWD/packages/cli/dist/index.js" "$tmp/mt"
out=$("$tmp/mt" --version)
[ "$out" = "mt 0.1.0" ] || { echo "FAIL: symlinked mt --version printed '$out' (entrypoint check broke)"; rm -rf "$tmp"; exit 1; }
"$tmp/mt" --help | grep -q "Usage: mt <command>" || { echo "FAIL: symlinked mt --help produced no usage"; rm -rf "$tmp"; exit 1; }
rm -rf "$tmp"

echo "== every command path resolves =="
for c in run explain install resume remote ls inspect info tool tools worker serve router vault skill agent mcp; do
  out=$(timeout 30 node packages/cli/dist/index.js "$c" --help 2>&1 || true)
  if printf '%s' "$out" | grep -q "ERR_MODULE_NOT_FOUND\|Cannot find module\|Cannot find package"; then
    echo "FAIL: module resolution broke for '$c':"
    printf '%s\n' "$out" | head -5
    exit 1
  fi
done

echo "checks ok"
