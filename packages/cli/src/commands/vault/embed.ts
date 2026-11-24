import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addEmbedKey,
  annotate,
  createEmbedStore,
  defaultEmbedPath,
  embedCredentialsConfigured,
  generateEmbedKey,
  listEmbedEntries,
  listEmbedKeys,
  rekeyEmbedStore,
  removeEmbedKey,
  retireEmbedKey,
  rotateEmbedKeys,
  rotateEmbedSecret,
  setEmbedSecret,
  useCase,
  useEmbedKey,
} from '@mt/core'
import { type VaultOptions, fail } from './args.js'
import { askSecret, readSuppliedValue, resolveNewPassword } from './prompts.js'

/**
 * Environment for the embedded-store commands. `--path` overrides the environment. Without
 * `MT_EMBED_PASSWORD(_FILE)` the core falls back to the built-in default password (with a
 * one-time warning), so no prompting is needed.
 */
export function embedEnv(options: VaultOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (options.path) env.MT_EMBED_PATH = options.path
  return env
}

export async function embedInitCommand(options: VaultOptions): Promise<void> {
  const path = resolve(options.path ?? defaultEmbedPath(process.env))
  if (existsSync(path)) {
    fail(`Embedded store already exists: ${path} (remove it first or pick --path)`)
  }
  const created = await createEmbedStore({ path }, embedEnv(options))
  console.log(`Created ${created}`)
  console.log('  mode: 0600')
}

annotate(embedInitCommand, useCase('UC067'))

export async function embedAddCommand(options: VaultOptions): Promise<void> {
  const name = options.positionals[1]
  if (!name) {
    fail('Usage: mt vault embed-add <name> [--secret <value>] [--username <name>]')
  }
  const env = embedEnv(options)
  const secret = options.secret ?? (await askSecret(`Secret for "${name}"`))
  if (!secret) fail('Missing secret: pass --secret (or run on a TTY to be prompted)')
  const result = await setEmbedSecret(
    { name, secret, username: options.username, notes: options.notes },
    { path: options.path, overwrite: options.force, kid: options.kid },
    env,
  )
  console.log(`Saved embedded secret "${name}" in ${result.path} (encryption key: ${result.kid})`)
}

annotate(embedAddCommand, useCase('UC067'))

export async function embedListCommand(options: VaultOptions): Promise<void> {
  const env = embedEnv(options)
  const path = defaultEmbedPath(env)
  const entries = await listEmbedEntries(env)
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

annotate(embedListCommand, useCase('UC067'))

export async function embedStatusCommand(options: VaultOptions): Promise<void> {
  const env = embedEnv(options)
  const path = defaultEmbedPath(env)
  console.log(`store: ${path}`)
  console.log(`  state: ${existsSync(path) ? 'exists' : 'missing'}`)
  const configured = embedCredentialsConfigured(env)
  console.log(
    `  credentials: ${configured ? 'configured' : 'no env password: see `mt vault master-key status` (key file, else built-in default = obfuscation only)'}`,
  )
  if (!existsSync(path)) return
  try {
    const entries = await listEmbedEntries(env)
    const keys = await listEmbedKeys({ path: options.path }, env)
    console.log(`  unlocked: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`)
    const active = keys.find((key) => key.status === 'active')
    console.log(`  encryption keys: ${keys.length} (active: ${active?.kid ?? 'none'})`)
  } catch (err) {
    console.log(`  locked: ${err instanceof Error ? err.message : String(err)}`)
  }
}

annotate(embedStatusCommand, useCase('UC067'))

export async function embedKeyringCommand(options: VaultOptions): Promise<void> {
  const action = options.positionals[1]
  const kidArg = options.positionals[2]
  const env = embedEnv(options)
  const where = { path: options.path }
  const usage = 'Usage: mt vault embed-keyring generate|add|list|use|retire|rm|rotate [options]'
  const needKid = (): string => kidArg ?? fail(`${usage}\n  ${action} needs a <kid>`)
  switch (action) {
    case 'generate': {
      const result = await generateEmbedKey(
        { ...where, kid: options.kid, note: options.notes, activate: !options.noActivate },
        env,
      )
      console.log(`Generated encryption key "${result.kid}" in ${result.path}`)
      console.log(`  status: ${result.active ? 'active' : 'retired (not used for new secrets)'}`)
      return
    }
    case 'add': {
      if (!options.kid)
        fail('Usage: mt vault embed-keyring add --kid <kid> [--enc-key-file <file>]')
      const key = await readSuppliedValue(
        options.encKeyFile,
        'encryption key file',
        `Encryption key for "${options.kid}"`,
      )
      if (!key)
        fail('Missing encryption key: use --enc-key-file, pipe it on stdin, or run on a TTY')
      const result = await addEmbedKey(
        { ...where, kid: options.kid, key, note: options.notes, activate: !options.noActivate },
        env,
      )
      console.log(`Added encryption key "${result.kid}" to ${result.path}`)
      console.log(`  status: ${result.active ? 'active' : 'retired (not used for new secrets)'}`)
      return
    }
    case 'list': {
      const keys = await listEmbedKeys(where, env)
      console.log(defaultEmbedPath(env))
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
      await useEmbedKey(needKid(), where, env)
      console.log(`Encryption key "${kidArg}" is now active for new secrets`)
      return
    case 'retire':
      await retireEmbedKey(needKid(), where, env)
      console.log(`Encryption key "${kidArg}" retired (still decrypts existing secrets)`)
      return
    case 'rm':
      await removeEmbedKey(needKid(), { ...where, force: options.force }, env)
      console.log(`Removed encryption key "${kidArg}"`)
      return
    case 'rotate': {
      const result = await rotateEmbedKeys(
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

annotate(embedKeyringCommand, useCase('UC070'))

export async function embedRekeyCommand(options: VaultOptions): Promise<void> {
  const env = embedEnv(options)
  const newPassword = await resolveNewPassword(options, env)
  const result = await rekeyEmbedStore({ path: options.path, newPassword }, env)
  console.log(
    `Re-keyed ${result.entries} secret${result.entries === 1 ? '' : 's'} in ${result.path}`,
  )
  console.log('  mode: 0600')
  console.log('  next: export the new password as MT_EMBED_PASSWORD (or MT_EMBED_PASSWORD_FILE)')
  console.log(
    '  tip: `mt vault embed-keyring rotate --reencrypt` also replaces the encryption keys',
  )
}

annotate(embedRekeyCommand, useCase('UC072'))

export async function embedRotateCommand(options: VaultOptions): Promise<void> {
  const name = options.positionals[1]
  if (!name || options.secret !== undefined) {
    fail(
      'Usage: mt vault embed-rotate <name> [--value-file <file>] (value via file, stdin or hidden prompt; never an argument)',
    )
  }
  const env = embedEnv(options)
  const value = await readSuppliedValue(options.valueFile, 'value file', `New value for "${name}"`)
  if (!value) fail('Missing new value: use --value-file, pipe it on stdin, or run on a TTY')
  const result = await rotateEmbedSecret({ name, secret: value }, { path: options.path }, env)
  console.log(`Rotated embedded secret "${name}" in ${result.path}`)
  console.log(`  rotatedAt: ${result.rotatedAt}`)
}

annotate(embedRotateCommand, useCase('UC074'))
