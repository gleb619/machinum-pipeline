# Installation — npm package, mt-cli wrapper, verify

> Part of [the installation guide](../installation.md).

## Path C — npm package (pre-release)

Not published to npm yet ([steering/product.md](../../steering/product.md)). `packages/mt/package.json`
declares `bin: { "mt": "./dist/bin.js" }`, so a global install puts **`mt`** on PATH — which collides
with Linux's `/usr/bin/mt` (see below). Until an aliased bin is published, use the wrapper.

## The `mt` name conflict → `mt-cli` wrapper (Linux)

Linux ships `/usr/bin/mt` (tape control, GNU cpio). This project's binary is also named `mt` → the
first hit on PATH wins, and `/usr/bin/mt` usually does:

```bash
$ which -a mt
/usr/bin/mt        # ← tape tool, not ours
/bin/mt
```

Fix: expose the binary under a different name through a **thin wrapper** in `~/.local/bin` (already on
PATH via `~/.bashrc` + `~/.bash_profile`; otherwise add `export PATH="$HOME/.local/bin:$PATH"`).

`~/.local/bin/mt-cli`:

```bash
#!/usr/bin/env bash
# mt-cli — thin wrapper around the machinum-pipeline standalone `mt` binary.
#   mt-cli <args>  ==  nvm use v22.20.0 && <repo>/packages/mt/dist/bin/mt <args>
set -uo pipefail

MT_CLI_BIN="${MT_CLI_BIN:-$PWD/packages/mt/dist/bin/mt}"

if [ ! -x "$MT_CLI_BIN" ]; then
  echo "mt-cli: binary not found or not executable: $MT_CLI_BIN" >&2
  echo "mt-cli: build it with 'pnpm build:bin' in the machinum-pipeline repo" >&2
  exit 127
fi

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
  if command -v nvm >/dev/null 2>&1; then
    nvm use v22.20.0 >/dev/null 2>&1 ||
      echo "mt-cli: warning: 'nvm use v22.20.0' failed" >&2
  fi
else
  echo "mt-cli: warning: nvm not found at $NVM_DIR/nvm.sh" >&2
fi

exec "$MT_CLI_BIN" "$@"
```

```bash
chmod +x ~/.local/bin/mt-cli
```

Why a wrapper and not a symlink: `nvm use v22.20.0` must run **before** the call, and `nvm` is a shell
function — a symlink cannot source it. The wrapper keeps the repo path in one place and survives a
rebuild (the path does not change).

- `MT_CLI_BIN` overrides the binary path (another checkout, a musl build, a copy in `/opt`).
- The binary is self-contained: the `nvm use` step is about the surrounding toolchain, not the binary.
- Inside a container there is no `/usr/bin/mt` conflict — see [Docker](docker.md).

## Verify

```bash
mt-cli --help        # Usage: mt <command> [options]
mt-cli --version     # mt 0.1.0
mt-cli init          # scaffolds mt.json + .mt/ (+ .mt/master.key) in the current dir
```
