#!/usr/bin/env bash
# Encrypted secrets store, zero config: built-in default password (public obfuscation only).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

export MT_SECRETS_PATH="$DEMO_DIR/secrets.json" # keep the store out of ~/.mt
rm -f "$MT_SECRETS_PATH" "$DEMO_DIR/result.jsonl"

"$MT" vault secrets-add demo-secrets --secret "sk-demo-FAKE-SECRET-0000"

export MT_VAULT=./vault.secrets.json
export MT_DEMO_VAULT_REF=vault://demo-secrets
NODE_OPTIONS='--import tsx' "$MT" run ./pipelines/pipe10-secrets.ts
echo "[demo] OK, result written to .demo/result.jsonl (entry + key length only)"
