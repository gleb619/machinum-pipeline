#!/bin/sh
# Seed the `agent` vault entry for the mt agent. Sourced by the container entrypoints.
#
# The entry names the provider, the default model and (when MT_OLLAMA_URL is set) the
# endpoint; no key is stored, so no secret ever lands in the image or the vault file. An
# entry that already exists is never touched. The file itself lives under `.mt/` /
# `$MT_HOME`, both gitignored.
#
# Usage: seed_agent_vault [cli ...] — the mt command to run, e.g. `seed_agent_vault mt` or
# `seed_agent_vault node /app/packages/cli/dist/index.js` (the dev container runs the Node CLI).
# MT_AGENT_VAULT overrides the entry name (default `agent`), MT_OLLAMA_MODEL the model.

# Legacy opt-in predicate: MT_AGENT_WEB=1/true or the `agent` command.
agent_enabled() {
  case "${MT_AGENT_WEB:-}" in
    1 | true) return 0 ;;
  esac
  [ "${1:-}" = "agent" ] && return 0
  return 1
}

# The webui agent API is on by default, so the container seeds the entry unless the operator
# explicitly turns the API off (`MT_AGENT_WEB=0` / `false`).
agent_seed_enabled() {
  case "$(printf '%s' "${MT_AGENT_WEB:-}" | tr '[:upper:]' '[:lower:]')" in
    0 | false) return 1 ;;
  esac
  return 0
}

seed_agent_vault() {
  if [ "$#" -eq 0 ]; then set -- mt; fi
  name="${MT_AGENT_VAULT:-agent}"
  model="${MT_OLLAMA_MODEL:-deepseek-v4.1-flash:cloud}"
  if "$@" vault show "$name" >/dev/null 2>&1; then
    return 0
  fi
  # The endpoint is an env-derived value, never a secret: store it on the entry when present.
  if [ -n "${MT_OLLAMA_URL:-}" ]; then
    "$@" vault add "$name" --user --provider ollama --base-url "$MT_OLLAMA_URL" --default-model "$model" >/dev/null 2>&1
    created=$?
  else
    "$@" vault add "$name" --user --provider ollama --default-model "$model" >/dev/null 2>&1
    created=$?
  fi
  if [ "$created" -eq 0 ]; then
    echo "seed-agent-vault: created the vault entry \"$name\" (provider ollama, model $model)" >&2
  else
    echo "seed-agent-vault: warning: could not create the vault entry \"$name\"" >&2
  fi
}
