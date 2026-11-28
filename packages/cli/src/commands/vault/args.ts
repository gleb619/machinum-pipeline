import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { VAULT_PROVIDERS, loadVault, vaultPaths } from '@mt/core'
import type { Vault } from '@mt/core'

export const USAGE = `Usage: mt vault <subcommand> [options]

Manage the vault: gitignored store of LLM endpoint data (URLs, key refs, headers).
Keys are never stored in plaintext: vault files hold only secrets:<name>, vlt:<name> or
keepass:<title> refs. The secrets store is the default backend and works without setup
(built-in default password, obfuscation only; set MT_SECRETS_PASSWORD to protect it).

Subcommands:
  list                  List entries (provider, base URL, model count)
  show <name>           Show one entry (secrets masked)
  add <name>            Add an entry (flags, or prompts when a TTY is attached);
                        a plaintext --api-key/--api-keys goes into the secrets store,
                        only the secrets:<name> ref is written to the vault file
  rm <name>             Remove an entry
  path                  Print the resolved vault paths and whether they exist
  init                  Create an empty vault file
  vlt-install           Download the vlt binary into ~/.mt/bin
  vlt-status            Show vlt binary location, version and session state
  keepass-init          Create an empty KeePass database
  keepass-add <title>   Add or update an entry in the KeePass database
  keepass-list          List KeePass entry titles (no secrets)
  keepass-status        KeePass database path and whether it can be unlocked
  secrets-init          Create an empty encrypted secrets store
  secrets-add <name>    Add or update a secret in the secrets store
  secrets-list          List secrets store entry names (no secrets)
  secrets-status        Secrets store path and whether it can be unlocked
  secrets-rekey         Change the store MASTER PASSWORD (default -> custom, or custom -> custom).
                        Current: MT_SECRETS_PASSWORD(_FILE) or the built-in default; new:
                        --new-password-file, $MT_SECRETS_NEW_PASSWORD(_FILE) or hidden prompt
  master-key <action>   Master key file that seals the secrets store (random 256-bit):
      generate [--user] [--path <file>] [--force] [--rekey]
                        create <project>/.mt/master.key (or ~/.mt/master.key with --user);
                        refuses to overwrite; --rekey re-wraps an existing store under it
      status            active source (env / env-file / project / user / default); never the key
      show-path         project and user key file locations
  secrets-rotate <name> Replace the VALUE of an existing stored secret under the active
                        encryption key, keeping its secrets:<name> ref (value: --value-file,
                        stdin or hidden prompt)
  secrets-keyring <action>  Manage the ENCRYPTION keys (kid) that seal secrets in the store:
      generate [--kid <kid>] [--note <text>] [--no-activate]   random 256-bit key
      add --kid <kid> [--enc-key-file <file>] [--note <text>] [--no-activate]
                        supplied key (64 hex chars, 32-byte base64, or a >=12 char
                        passphrase stretched with scrypt); file, stdin or hidden prompt
      list              kid, status, created, secret count (never key material)
      use <kid>         make a key the active one for NEW secrets
      retire <kid>      still decrypts existing secrets, never used for new ones
      rm <kid> [--force]  remove a key (refused while secrets still use it)
      rotate [--kid <kid>] [--reencrypt]  generate + activate a new key; --reencrypt
                        re-seals every secret under it

Options:
  --provider <name>     Provider: ${VAULT_PROVIDERS.join(' | ')}
  --base-url <url>      Base URL of the endpoint
  --api-key <key>       API key (masked in all output)
  --api-keys <k1,k2>    API key pool
  --models <a,b>        Available models
  --default-model <m>   Default model
  --notes <text>        Free-form note
  --secret <value>      Secret value for keepass-add / secrets-add (never logged)
  --username <name>     User name for keepass-add / secrets-add
  --group <path>        KeePass group for keepass-add (e.g. LLM/API)
  --path <file>         KeePass / secrets store path (--path or $MT_KEEPASS_PATH / $MT_SECRETS_PATH)
  --key-file <file>     KeePass key file
  --user                Use the user vault (~/.mt/vault.json) instead of the project one
  --reveal              Print secret values unmasked
  --new-password-file <file>  New master password for secrets-rekey (never a CLI value)
  --value-file <file>   New secret value for secrets-rotate (never a CLI value)
  --enc-key-file <file> Supplied encryption key for secrets-keyring add (never a CLI value)
  --kid <kid>           Encryption key id: secrets-add stores the secret under it
                        (default: active key); secrets-keyring uses it as the key id
  --note <text>         Note for secrets-keyring generate / add (same as --notes)
  --no-activate         secrets-keyring generate / add: keep the current active key
  --rekey               master-key generate: re-wrap the existing secrets store under the new key
  --reencrypt           secrets-keyring rotate: re-seal all secrets under the new key
  --force               Overwrite an existing entry / stored secret
  -h, --help            Show this help
`

export interface VaultOptions {
  user: boolean
  reveal: boolean
  force: boolean
  help: boolean
  provider?: string
  baseUrl?: string
  apiKey?: string
  apiKeys?: string[]
  models?: string[]
  defaultModel?: string
  notes?: string
  secret?: string
  username?: string
  group?: string
  path?: string
  keyFile?: string
  newPasswordFile?: string
  encKeyFile?: string
  kid?: string
  noActivate: boolean
  reencrypt: boolean
  rekey: boolean
  valueFile?: string
  positionals: string[]
}

/** Resolved vault locations: read order, plus the file writes go to. */
export interface VaultTargets {
  user: string
  project: string
  read: string[]
  write: string
}

export function fail(message: string): never {
  throw new Error(message)
}

export function splitList(value: string): string[] | undefined {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts : undefined
}

export function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1]
  if (value === undefined) fail(`Option ${flag} requires a value`)
  return value
}

export function parseArgs(args: string[]): VaultOptions {
  const options: VaultOptions = {
    user: false,
    reveal: false,
    force: false,
    noActivate: false,
    reencrypt: false,
    rekey: false,
    help: false,
    positionals: [],
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (!arg) continue
    switch (arg) {
      case '--provider':
        options.provider = takeValue(args, i, arg)
        i++
        break
      case '--base-url':
        options.baseUrl = takeValue(args, i, arg)
        i++
        break
      case '--api-key':
        options.apiKey = takeValue(args, i, arg)
        i++
        break
      case '--api-keys':
        options.apiKeys = splitList(takeValue(args, i, arg))
        i++
        break
      case '--models':
        options.models = splitList(takeValue(args, i, arg))
        i++
        break
      case '--default-model':
        options.defaultModel = takeValue(args, i, arg)
        i++
        break
      case '--note':
      case '--notes':
        options.notes = takeValue(args, i, arg)
        i++
        break
      case '--secret':
        options.secret = takeValue(args, i, arg)
        i++
        break
      case '--username':
        options.username = takeValue(args, i, arg)
        i++
        break
      case '--group':
        options.group = takeValue(args, i, arg)
        i++
        break
      case '--path':
        options.path = takeValue(args, i, arg)
        i++
        break
      case '--key-file':
        options.keyFile = takeValue(args, i, arg)
        i++
        break
      case '--new-password-file':
        options.newPasswordFile = takeValue(args, i, arg)
        i++
        break
      case '--enc-key-file':
        options.encKeyFile = takeValue(args, i, arg)
        i++
        break
      case '--kid':
        options.kid = takeValue(args, i, arg)
        i++
        break
      case '--no-activate':
        options.noActivate = true
        break
      case '--reencrypt':
        options.reencrypt = true
        break
      case '--rekey':
        options.rekey = true
        break
      case '--value-file':
        options.valueFile = takeValue(args, i, arg)
        i++
        break
      case '--user':
        options.user = true
        break
      case '--reveal':
        options.reveal = true
        break
      case '--force':
        options.force = true
        break
      case '-h':
      case '--help':
        options.help = true
        break
      default:
        if (arg.startsWith('-')) fail(`Unknown option: ${arg}`)
        options.positionals.push(arg)
    }
  }
  return options
}

/** Vault file locations: `MT_VAULT` wins, then the user file, then the project file. */
export function resolveTargets(
  options: VaultOptions,
  cwd: string,
  env: NodeJS.ProcessEnv,
): VaultTargets {
  const mtHome = env.MT_HOME || join(env.HOME || homedir(), '.mt')
  const user = join(mtHome, 'vault.json')
  const project = join(resolve(cwd), '.mt', 'vault.json')
  const read = vaultPaths(cwd, env)
  const write = env.MT_VAULT ? resolve(env.MT_VAULT) : options.user ? user : project
  return { user, project, read, write }
}

/** Load a single vault file (the merged view would pull in the other files' entries).
 * Resolution of secret refs is skipped so stored refs round-trip unchanged on save. */
export function loadSingle(path: string, env: NodeJS.ProcessEnv): Promise<Vault> {
  return loadVault(process.cwd(), { ...env, MT_VAULT: path }, { resolveRefs: false })
}

export function unknownEntryMessage(name: string, vault: Vault): string {
  const names = Object.keys(vault.entries)
  return `Unknown vault entry "${name}". Available entries: ${names.length ? names.join(', ') : '(none)'}`
}
