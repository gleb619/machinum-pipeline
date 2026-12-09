import {
  DEFAULT_SECRET_WARNING,
  defaultSecretStorePath,
  listSecretEntries,
  masterKeyPaths,
  pathExists,
  secretsCredentialsConfigured,
  secretsDisabled,
} from '@mt/core'
import {
  defaultKeepassPath,
  findVlt,
  keepassDisabled,
  listKeepassEntries,
  vltResolutionDisabled,
} from '@mt/plugins'
import { VLT_SESSION_PATTERN } from '../constants.js'
import {
  type CollectedRef,
  type PlaintextKeyLocation,
  type SecretBackendPrefix,
  type SecretRefLocation,
  collectSecretReferences,
  displayPath,
} from './secrets-references.js'
import { VltFindError, listVltNames } from './secrets-vlt.js'

/**
 * Read-only vault inventory behind `GET /api/secrets` (T379).
 *
 * Names and locations only: secret values are never read into the response. References come from
 * the effective `mt.json` and from every vault file the project would load, so each backend row
 * can point back at the config path that uses it. Backends that can enumerate themselves (`secrets:`,
 * `keepass:`, `vlt:`) contribute their own key names; failures are warnings, never a 500.
 */

export type { SecretBackendPrefix, SecretRefLocation } from './secrets-references.js'

export interface SecretKeyInfo {
  name: string
  /** `true`/`false` from the backend listing; `null` when presence cannot be checked. */
  present: boolean | null
  references: SecretRefLocation[]
}

export interface SecretBackendInfo {
  prefix: SecretBackendPrefix
  label: string
  description: string
  /** False when `MT_SECRETS` / `MT_VLT` / `MT_KEEPASS` disables resolution. */
  enabled: boolean
  /** Store file, KeePass database or vlt executable exists. */
  present: boolean
  /** Inspected path or executable; never secret material. */
  location: string
  keys: SecretKeyInfo[]
  warning: string | null
}

export interface SecretsInventory {
  schemaVersion: 1
  backends: SecretBackendInfo[]
  /** Vault fields holding a plaintext key: location only, never the value. */
  plaintext: PlaintextKeyLocation[]
  warnings: string[]
}

interface KeepassListing {
  title: string
  uuid: string
  group?: string
}

/** An unlisted reference is known absent (`listed`, `missing`) or unknowable (`unknown`). */
type ListingState = 'listed' | 'missing' | 'unknown'

export async function buildSecretsInventory(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SecretsInventory> {
  const projectEnv = { ...env, MT_PROJECT_ROOT: projectRoot }
  const warnings: string[] = []
  const { references, plaintext } = await collectSecretReferences(projectRoot, projectEnv, warnings)

  const backends = await Promise.all([
    secretsBackend(projectRoot, references, projectEnv),
    vltBackend(projectRoot, references, projectEnv),
    keepassBackend(projectRoot, references, projectEnv),
  ])
  const secrets = backends.find((backend) => backend.prefix === 'secrets:')
  if (secrets?.enabled && secrets.present && (await masterKeyMissing(projectEnv))) {
    warnings.push(DEFAULT_SECRET_WARNING)
  }
  return { schemaVersion: 1, backends, plaintext, warnings }
}

/** No env password/file and no project or user master key: the store uses the built-in password. */
async function masterKeyMissing(env: NodeJS.ProcessEnv): Promise<boolean> {
  if (secretsCredentialsConfigured(env)) return false
  const paths = masterKeyPaths(env)
  return !(await pathExists(paths.project)) && !(await pathExists(paths.user))
}

async function secretsBackend(
  projectRoot: string,
  references: CollectedRef[],
  env: NodeJS.ProcessEnv,
): Promise<SecretBackendInfo> {
  const prefix: SecretBackendPrefix = 'secrets:'
  const enabled = !secretsDisabled(env)
  const rawLocation = defaultSecretStorePath(env)
  const present = await pathExists(rawLocation)
  let listed: string[] = []
  let listing: ListingState = 'unknown'
  let warning: string | null = null

  if (!enabled) {
    warning = 'Disabled by MT_SECRETS=false.'
  } else if (!present) {
    listing = 'missing'
    warning = `No secrets store at ${displayPath(projectRoot, rawLocation)}.`
  } else {
    try {
      listed = (await listSecretEntries(env)).map((entry) => entry.name)
      listing = 'listed'
    } catch (error) {
      warning = `Cannot list the secrets store: ${messageOf(error)}`
    }
  }

  return {
    prefix,
    label: 'Encrypted secrets store',
    description: 'Built-in AES-256-GCM store; references use secrets:<name>.',
    enabled,
    present,
    location: displayPath(projectRoot, rawLocation),
    keys: mergeSimpleKeys(prefix, references, listed, listing),
    warning,
  }
}

async function vltBackend(
  projectRoot: string,
  references: CollectedRef[],
  env: NodeJS.ProcessEnv,
): Promise<SecretBackendInfo> {
  const prefix: SecretBackendPrefix = 'vlt:'
  const enabled = !vltResolutionDisabled(env)
  const binary = enabled ? await findVlt(env) : undefined
  const present = binary !== undefined
  let listed: string[] = []
  let listing: ListingState = 'unknown'
  let warning: string | null = null

  if (!enabled) {
    warning = 'Disabled by MT_VLT=false.'
  } else if (binary === undefined) {
    warning = 'vlt binary not found. Install it with `mt vault vlt-install`.'
  } else {
    try {
      listed = await listVltNames(binary, env)
      listing = 'listed'
    } catch (error) {
      warning = vltFindWarning(error, binary, projectRoot)
    }
  }

  return {
    prefix,
    label: 'vlt CLI',
    description: 'External vlt vault; references use vlt:<name>.',
    enabled,
    present,
    location: binary === undefined ? 'vlt (not found)' : displayPath(projectRoot, binary),
    keys: mergeSimpleKeys(prefix, references, listed, listing),
    warning,
  }
}

function vltFindWarning(error: unknown, binary: string, projectRoot: string): string {
  if (!(error instanceof VltFindError)) {
    return `Cannot list vlt secrets: ${messageOf(error)}`
  }
  if (error.timedOut) {
    return 'vlt find timed out after 5 s. Check the vlt CLI and retry.'
  }
  if (error.code === 'ENOENT' || error.code === 'EACCES') {
    const executable = displayPath(projectRoot, binary)
    return `Cannot execute ${executable} (${error.code}). Reinstall it with \`mt vault vlt-install\`.`
  }
  if (VLT_SESSION_PATTERN.test(error.stderr)) {
    return 'vlt session locked or expired. Run `vlt login` and retry.'
  }
  const exitDetail =
    error.exitCode !== null
      ? ` (exit code ${error.exitCode})`
      : error.signal !== null
        ? ` (signal ${error.signal})`
        : ''
  const summary = error.stderr === '' ? '' : `: ${error.stderr}`
  return `vlt find failed${exitDetail}${summary}.`
}

async function keepassBackend(
  projectRoot: string,
  references: CollectedRef[],
  env: NodeJS.ProcessEnv,
): Promise<SecretBackendInfo> {
  const prefix: SecretBackendPrefix = 'keepass:'
  const enabled = !keepassDisabled(env)
  const rawLocation = defaultKeepassPath(env)
  const present = await pathExists(rawLocation)
  let listed: KeepassListing[] = []
  let listing: ListingState = 'unknown'
  let warning: string | null = null

  if (!enabled) {
    warning = 'Disabled by MT_KEEPASS=false.'
  } else if (!present) {
    listing = 'missing'
    warning = `No KeePass database at ${displayPath(projectRoot, rawLocation)}.`
  } else {
    try {
      listed = await listKeepassEntries(env)
      listing = 'listed'
    } catch (error) {
      warning = `Cannot list the KeePass database: ${messageOf(error)}`
    }
  }

  return {
    prefix,
    label: 'KeePass database',
    description: 'KeePass .kdbx entries; references use keepass:<title|uuid>.',
    enabled,
    present,
    location: displayPath(projectRoot, rawLocation),
    keys: mergeKeepassKeys(references, listed, listing),
    warning,
  }
}

function mergeSimpleKeys(
  prefix: SecretBackendPrefix,
  references: CollectedRef[],
  listed: string[],
  listing: ListingState,
): SecretKeyInfo[] {
  const keys = new Map<string, SecretKeyInfo>()
  for (const name of listed) {
    keys.set(name, { name, present: true, references: [] })
  }
  for (const ref of references) {
    if (ref.prefix !== prefix) continue
    const existing = keys.get(ref.name)
    if (existing !== undefined) {
      addReference(existing, ref.location)
      continue
    }
    keys.set(ref.name, {
      name: ref.name,
      present: listing === 'unknown' ? null : false,
      references: [ref.location],
    })
  }
  return sortKeys(keys)
}

function mergeKeepassKeys(
  references: CollectedRef[],
  listed: KeepassListing[],
  listing: ListingState,
): SecretKeyInfo[] {
  const keys = new Map<string, SecretKeyInfo>()
  const aliases = new Map<string, string>()
  for (const entry of listed) {
    const canonical = entry.group ? `${entry.group}/${entry.title}` : entry.title
    if (!keys.has(canonical))
      keys.set(canonical, { name: canonical, present: true, references: [] })
    for (const alias of [canonical, entry.title, entry.uuid, normalizeUuid(entry.uuid)]) {
      aliases.set(alias.toLowerCase(), canonical)
    }
  }
  for (const ref of references) {
    if (ref.prefix !== 'keepass:') continue
    const canonical =
      aliases.get(ref.name.toLowerCase()) ?? aliases.get(normalizeUuid(ref.name)) ?? null
    if (canonical !== null) {
      const existing = keys.get(canonical)
      if (existing !== undefined) addReference(existing, ref.location)
      continue
    }
    const existing = keys.get(ref.name)
    if (existing !== undefined) {
      addReference(existing, ref.location)
      continue
    }
    keys.set(ref.name, {
      name: ref.name,
      present: listing === 'unknown' ? null : false,
      references: [ref.location],
    })
  }
  return sortKeys(keys)
}

function addReference(key: SecretKeyInfo, location: SecretRefLocation): void {
  const duplicate = key.references.some(
    (ref) => ref.file === location.file && ref.path === location.path,
  )
  if (!duplicate) key.references.push(location)
}

function sortKeys(keys: Map<string, SecretKeyInfo>): SecretKeyInfo[] {
  return [...keys.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function normalizeUuid(value: string): string {
  return value.toLowerCase().replace(/[{}\s-]/g, '')
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
