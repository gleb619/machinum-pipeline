#!/bin/sh
# Seed the `agent` vault entry for the mt agent. Sourced by the container entrypoints.
#
# The entry names the provider and the default model only: the endpoint comes from
# MT_OLLAMA_URL and no key is stored, so no secret ever lands in the image or the vault
# file. An entry that already exists is never touched.
#
# Usage: seed_agent_vault [cli ...] — the mt command to run, e.g. `seed_agent_vault mt` or
# `seed_agent_vault node /app/packages/cli/dist/index.js` (the dev container runs the Node CLI).
# MT_AGENT_VAULT overrides the entry name, MT_OLLAMA_MODEL the model.

# True when the agent is enabled: MT_AGENT_WEB=1 (the compose default) or the `agent` command.
agent_enabled() {
  case "${MT_AGENT_WEB:-}" in
    1 | true) return 0 ;;
  esac
  [ "${1:-}" = "agent" ] && return 0
  return 1
}

seed_agent_vault() {
  if [ "$#" -eq 0 ]; then set -- mt; fi
  name="${MT_AGENT_VAULT:-agent}"
  model="${MT_OLLAMA_MODEL:-deepseek-v4.1-flash:cloud}"
  if "$@" vault show "$name" >/dev/null 2>&1; then
    return 0
  fi
  if "$@" vault add "$name" --user --provider ollama --default-model "$model" >/dev/null 2>&1; then
    echo "seed-agent-vault: created the vault entry \"$name\" (provider ollama, model $model)" >&2
  else
    echo "seed-agent-vault: warning: could not create the vault entry \"$name\"" >&2
  fi
}
