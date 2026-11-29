/**
 * Static module-level constants for @mt/plugins.
 *
 * This is the only home for immutable literals and defaults shared across modules.
 * Values derived from runtime input stay next to their use with a
 * `// constants-allow: <reason>` comment (see docs/steering/structure.md).
 */

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const VLT_REPO = 'ladzaretti/vlt-cli'

export const VLT_INSTALL_HINT =
  'vlt binary not found. Install it with `mt vault vlt-install`, or run: ' +
  'curl -sSL https://raw.githubusercontent.com/ladzaretti/vlt-cli/main/install.sh | bash'

export const VLT_STATIC_BUILD_HINT =
  'Build a static binary instead: ' +
  'docker run --rm -v ~/.mt/bin:/out golang:1.24 bash -c ' +
  "'git clone --depth 1 https://github.com/ladzaretti/vlt-cli /src && cd /src && " +
  "CGO_ENABLED=0 make build && cp bin/vlt bin/vltd /out/'"

export const GO_ARCH: Record<string, string> = { x64: 'amd64', arm64: 'arm64', ia32: '386' }

export const TAR_BLOCK = 512

export const ZIP_LOCAL_HEADER = 0x04034b50

export const ZIP_CENTRAL_HEADER = 0x02014b50

export const ZIP_EOCD = 0x06054b50
