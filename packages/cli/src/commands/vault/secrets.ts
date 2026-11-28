import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addSecretKey,
  annotate,
  createSecretStore,
  defaultSecretStorePath,
  generateSecretKey,
  listSecretEntries,
  listSecretKeys,
  rekeySecretStore,
  removeSecretKey,
  retireSecretKey,
  rotateSecret,
  rotateSecretKeys,
  secretsCredentialsConfigured,
  setSecret,
  useCase,
  useSecretKey,
} from '@mt/core'
import { type VaultOptions, fail } from './args.js'
import { askSecret, readSuppliedValue, resolveNewPassword } from './prompts.js'

/**
 * Environment for the secrets-store commands. `--path` overrides the environment. Without
 * `MT_SECRETS_PASSWORD(_FILE)` the core falls back to the built-in default password (with a
 * one-time warning), so no prompting is needed.
 */
export function secretsEnv(options: VaultOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (options.path) env.MT_SECRETS_PATH = options.path
  return env
}

export async function secretsInitCommand(options: VaultOptions): Promise<void> {
  const path = resolve(options.path ?? defaultSecretStorePath(process.env))
  if (existsSync(path)) {
    fail(`Secrets store already exists: ${path} (remove it first or pick --path)`)
  }
  const created = await createSecretStore({ path }, secretsEnv(options))
  console.log(`Created ${created}`)
  console.log('  mode: 0600')
}

annotate(secretsInitCommand, useCase('UC067'))

export async function secretsAddCommand(options: VaultOptions): Promise<void> {
  const name = options.positionals[1]
  if (!name) {
    fail('Usage: mt vault secrets-add <name> [--secret <value>] [--username <name>]')
  }
  const env = secretsEnv(options)
  const secret = options.secret ?? (await askSecret(`Secret for "${name}"`))
  if (!secret) fail('Missing secret: pass --secret (or run on a TTY to be prompted)')
  const result = await setSecret(
    { name, secret, username: options.username, notes: options.notes },
    { path: options.path, overwrite: options.force, kid: options.kid },
    env,
  )
  console.log(`Saved secret "${name}" in ${result.path} (encryption key: ${result.kid})`)
}

annotate(secretsAddCommand, useCase('UC067'))

export async function secretsListCommand(options: VaultOptions): Promise<void> {
  const env = secretsEnv(options)
  const path = defaultSecretStorePath(env)
  const entries = await listSecretEntries(env)
  console.log(path)
  if (entries.length === 0) {
    console.log('  No entries.')
    return
  }
  const nameWidth = Math.max(4, ...entries.map((entry) => entry.name.length))
  const userWidth = Math.max(8, ...entries.map((entry) => (entry.username ?? '-').length))
  const kidWidth = Math.max(3, ...entries.map((entry) => entry.kid.length))
  for (const entry of entries) {
    const stamps = [
      `created ${entry.createdAt}`,
      entry.rotatedAt ? `rotated ${entry.rotatedAt}` : '',
    ]
    console.log(
      `  ${entry.name.padEnd(nameWidth)}  ${(entry.username ?? '-').padEnd(userWidth)}  ${entry.kid.padEnd(kidWidth)}  ${stamps.filter(Boolean).join('  ')}`,
    )
  }
}

annotate(secretsListCommand, useCase('UC067'))

export async function secretsStatusCommand(options: VaultOptions): Promise<void> {
  const env = secretsEnv(options)
  const path = defaultSecretStorePath(env)
  console.log(`store: ${path}`)
  console.log(`  state: ${existsSync(path) ? 'exists' : 'missing'}`)
  const configured = secretsCredentialsConfigured(env)
  console.log(
    `  credentials: ${configured ? 'configured' : 'no env password: see `mt vault master-key status` (key file, else built-in default = obfuscation only)'}`,
  )
  if (!existsSync(path)) return
  try {
    const entries = await listSecretEntries(env)
    const keys = await listSecretKeys({ path: options.path }, env)
    console.log(`  unlocked: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`)
    const active = keys.find((key) => key.status === 'active')
    console.log(`  encryption keys: ${keys.length} (active: ${active?.kid ?? 'none'})`)
  } catch (err) {
    console.log(`  locked: ${err instanceof Error ? err.message : String(err)}`)
  }
}

annotate(secretsStatusCommand, useCase('UC067'))

export async function secretsKeyringCommand(options: VaultOptions): Promise<void> {
  const action = options.positionals[1]
  const kidArg = options.positionals[2]
  const env = secretsEnv(options)
  const where = { path: options.path }
  const usage = 'Usage: mt vault secrets-keyring generate|add|list|use|retire|rm|rotate [options]'
  const needKid = (): string => kidArg ?? fail(`${usage}\n  ${action} needs a <kid>`)
  switch (action) {
    case 'generate': {
      const result = await generateSecretKey(
        { ...where, kid: options.kid, note: options.notes, activate: !options.noActivate },
        env,
      )
      console.log(`Generated encryption key "${result.kid}" in ${result.path}`)
      console.log(`  status: ${result.active ? 'active' : 'retired (not used for new secrets)'}`)
      return
    }
    case 'add': {
      if (!options.kid)
        fail('Usage: mt vault secrets-keyring add --kid <kid> [--enc-key-file <file>]')
      const key = await readSuppliedValue(
        options.encKeyFile,
        'encryption key file',
        `Encryption key for "${options.kid}"`,
      )
      if (!key)
        fail('Missing encryption key: use --enc-key-file, pipe it on stdin, or run on a TTY')
      const result = await addSecretKey(
        { ...where, kid: options.kid, key, note: options.notes, activate: !options.noActivate },
        env,
      )
      console.log(`Added encryption key "${result.kid}" to ${result.path}`)
      console.log(`  status: ${result.active ? 'active' : 'retired (not used for new secrets)'}`)
      return
    }
    case 'list': {
      const keys = await listSecretKeys(where, env)
      console.log(defaultSecretStorePath(env))
      const kidWidth = Math.max(3, ...keys.map((key) => key.kid.length))
      for (const key of keys) {
        const note = key.note ? `  ${key.note}` : ''
        console.log(
          `  ${key.kid.padEnd(kidWidth)}  ${key.status.padEnd(7)}  ${key.secrets} secret${key.secrets === 1 ? ' ' : 's'}  created ${key.createdAt}${note}`,
        )
      }
      return
    }
    case 'use':
      await useSecretKey(needKid(), where, env)
      console.log(`Encryption key "${kidArg}" is now active for new secrets`)
      return
    case 'retire':
      await retireSecretKey(needKid(), where, env)
      console.log(`Encryption key "${kidArg}" retired (still decrypts existing secrets)`)
      return
    case 'rm':
      await removeSecretKey(needKid(), { ...where, force: options.force }, env)
      console.log(`Removed encryption key "${kidArg}"`)
      return
    case 'rotate': {
      const result = await rotateSecretKeys(
        { ...where, kid: options.kid, note: options.notes, reencrypt: options.reencrypt },
        env,
      )
      console.log(`Generated and activated encryption key "${result.kid}" in ${result.path}`)
      console.log(
        options.reencrypt
          ? `  re-encrypted ${result.reencrypted} secret${result.reencrypted === 1 ? '' : 's'}`
          : '  existing secrets keep their old key (use --reencrypt to move them)',
      )
      return
    }
    default:
      return fail(usage)
  }
}

annotate(secretsKeyringCommand, useCase('UC070'))

export async function secretsRekeyCommand(options: VaultOptions): Promise<void> {
  const env = secretsEnv(options)
  const newPassword = await resolveNewPassword(options, env)
  const result = await rekeySecretStore({ path: options.path, newPassword }, env)
  console.log(
    `Re-keyed ${result.entries} secret${result.entries === 1 ? '' : 's'} in ${result.path}`,
  )
  console.log('  mode: 0600')
  console.log(
    '  next: export the new password as MT_SECRETS_PASSWORD (or MT_SECRETS_PASSWORD_FILE)',
  )
  console.log(
    '  tip: `mt vault secrets-keyring rotate --reencrypt` also replaces the encryption keys',
  )
}

annotate(secretsRekeyCommand, useCase('UC072'))

export async function secretsRotateCommand(options: VaultOptions): Promise<void> {
  const name = options.positionals[1]
  if (!name || options.secret !== undefined) {
    fail(
      'Usage: mt vault secrets-rotate <name> [--value-file <file>] (value via file, stdin or hidden prompt; never an argument)',
    )
  }
  const env = secretsEnv(options)
  const value = await readSuppliedValue(options.valueFile, 'value file', `New value for "${name}"`)
  if (!value) fail('Missing new value: use --value-file, pipe it on stdin, or run on a TTY')
  const result = await rotateSecret({ name, secret: value }, { path: options.path }, env)
  console.log(`Rotated secret "${name}" in ${result.path}`)
  console.log(`  rotatedAt: ${result.rotatedAt}`)
}

annotate(secretsRotateCommand, useCase('UC074'))
