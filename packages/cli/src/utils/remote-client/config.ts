import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_REMOTE_SYNC,
  isSecretRef,
  readMtConfig,
  resolveProjectId,
  resolveSecretValue,
} from '@mt/core'
import { resolveKeepassValue, resolveVltValue } from '@mt/plugins'
import { normalizeBaseUrl } from './http.js'
import type { RemoteConfigOverrides, ResolvedRemoteConfig } from './types.js'

export async function resolveRemoteConfig(
  root: string,
  overrides: RemoteConfigOverrides = {},
): Promise<ResolvedRemoteConfig> {
  const config = await readMtConfig(root)
  const url = overrides.url ?? config.remote?.url
  if (!url) throw new Error('Missing remote URL: set mt.json remote.url or pass --url')
  const tokenRef = overrides.tokenRef ?? config.remote?.tokenRef
  const token = await resolveRemoteToken(tokenRef)
  const mode = config.remote?.sync?.mode ?? DEFAULT_REMOTE_SYNC.mode
  if (mode === 'git') {
    throw new Error('remote.sync.mode "git" is not implemented yet; use "http"')
  }
  return {
    url: normalizeBaseUrl(url),
    token,
    projectId: resolveProjectId(root, overrides.projectId ?? config.remote?.projectId),
    include: config.remote?.sync?.include,
    exclude: config.remote?.sync?.exclude,
    maxFileBytes: config.remote?.sync?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    mode,
  }
}

/**
 * A `--token-ref` / `remote.tokenRef` bare value names an env var (plaintext never allowed there);
 * a bare `MT_SERVE_TOKEN` value IS the token, as the server's `resolveServeToken()` reads it.
 * `env:` and `vlt:` / `keepass:` / `secrets:` refs resolve identically for both sources.
 */
async function resolveToken(value: string, bareValueIsEnvName: boolean): Promise<string> {
  if (value.startsWith('env:')) {
    const name = value.slice('env:'.length)
    const secret = process.env[name]?.trim()
    if (!secret) throw new Error(`Remote token environment variable "${name}" is not set`)
    return secret
  }
  if (isSecretRef(value)) {
    let resolved = await resolveVltValue(value, process.env)
    resolved = await resolveKeepassValue(resolved, process.env)
    return resolveSecretValue(resolved, process.env)
  }
  if (!bareValueIsEnvName) return value
  const secret = process.env[value]?.trim()
  if (!secret) {
    throw new Error(`Remote token environment variable "${value}" is not set or empty`)
  }
  return secret
}

export async function resolveRemoteToken(ref: string | undefined): Promise<string | undefined> {
  const explicit = ref?.trim()
  if (explicit) return resolveToken(explicit, true)
  const fromEnv = process.env.MT_SERVE_TOKEN?.trim()
  return fromEnv ? resolveToken(fromEnv, false) : undefined
}
