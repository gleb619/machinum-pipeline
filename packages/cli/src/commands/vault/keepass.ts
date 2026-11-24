import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { annotate, useCase } from '@mt/core'
import {
  addKeepassSecret,
  createKeepassDatabase,
  defaultKeepassPath,
  keepassCredentialsConfigured,
  listKeepassEntries,
} from '@mt/plugins'
import { type VaultOptions, fail } from './args.js'
import { askSecret } from './prompts.js'

/**
 * Environment for the KeePass commands. `--path` / `--key-file` override the
 * environment; when no credentials are configured and a TTY is attached, the
 * master password is prompted for (keystrokes hidden). Otherwise the core
 * resolver reports the missing configuration.
 */
async function keepassEnv(options: VaultOptions, prompt: boolean): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (options.path) env.MT_KEEPASS_PATH = options.path
  if (options.keyFile) env.MT_KEEPASS_KEY_FILE = options.keyFile
  if (prompt && !keepassCredentialsConfigured(env)) {
    const password = await askSecret('KeePass master password')
    if (password) env.MT_KEEPASS_PASSWORD = password
  }
  return env
}

annotate(keepassEnv, useCase('UC066'))

export async function keepassInitCommand(options: VaultOptions): Promise<void> {
  const path = resolve(options.path ?? defaultKeepassPath(process.env))
  if (existsSync(path)) {
    fail(`KeePass database already exists: ${path} (remove it first or pick --path)`)
  }
  const env = await keepassEnv(options, false)
  let password = env.MT_KEEPASS_PASSWORD
  if (!keepassCredentialsConfigured(env)) {
    if (!process.stdin.isTTY) {
      fail(
        'Missing KeePass credentials: set MT_KEEPASS_PASSWORD (or MT_KEEPASS_KEY_FILE) for non-interactive use',
      )
    }
    const first = await askSecret('Master password')
    if (!first) fail('Master password must be non-empty (or pass --key-file)')
    const second = await askSecret('Repeat master password')
    if (first !== second) fail('Passwords do not match')
    password = first
  }
  const created = await createKeepassDatabase({ path, password, keyFile: options.keyFile }, env)
  console.log(`Created ${created}`)
  console.log('  mode: 0600')
}

annotate(keepassInitCommand, useCase('UC066'))

export async function keepassAddCommand(options: VaultOptions): Promise<void> {
  const title = options.positionals[1]
  if (!title) {
    fail(
      'Usage: mt vault keepass-add <title> [--secret <value>] [--username <name>] [--group <path>]',
    )
  }
  const env = await keepassEnv(options, true)
  const secret = options.secret ?? (await askSecret(`Secret for "${title}"`))
  if (!secret) fail('Missing secret: pass --secret (or run on a TTY to be prompted)')
  const result = await addKeepassSecret(
    {
      title,
      secret,
      username: options.username,
      group: options.group,
      notes: options.notes,
    },
    { path: options.path, keyFile: options.keyFile },
    env,
  )
  console.log(`Saved KeePass entry "${title}" in ${result.path}`)
  console.log(`  uuid: ${result.uuid}`)
}

annotate(keepassAddCommand, useCase('UC066'))

export async function keepassListCommand(options: VaultOptions): Promise<void> {
  const env = await keepassEnv(options, true)
  const path = defaultKeepassPath(env)
  const entries = await listKeepassEntries(env)
  console.log(path)
  if (entries.length === 0) {
    console.log('  No entries.')
    return
  }
  const rows = entries.map((entry) => ({
    title: entry.group ? `${entry.group}/${entry.title}` : entry.title,
    username: entry.username ?? '-',
    uuid: entry.uuid,
  }))
  const titleWidth = Math.max(5, ...rows.map((row) => row.title.length))
  const userWidth = Math.max(8, ...rows.map((row) => row.username.length))
  for (const row of rows) {
    console.log(`  ${row.title.padEnd(titleWidth)}  ${row.username.padEnd(userWidth)}  ${row.uuid}`)
  }
}

annotate(keepassListCommand, useCase('UC066'))

export async function keepassStatusCommand(options: VaultOptions): Promise<void> {
  const env = await keepassEnv(options, false)
  const path = defaultKeepassPath(env)
  console.log(`database: ${path}`)
  console.log(`  state: ${existsSync(path) ? 'exists' : 'missing'}`)
  const configured = keepassCredentialsConfigured(env)
  console.log(
    `  credentials: ${configured ? 'configured' : 'missing — set MT_KEEPASS_PASSWORD or MT_KEEPASS_PASSWORD_FILE'}`,
  )
  if (!existsSync(path) || !configured) return
  try {
    const entries = await listKeepassEntries(env)
    console.log(`  unlocked: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`)
  } catch (err) {
    console.log(`  locked: ${err instanceof Error ? err.message : String(err)}`)
  }
}

annotate(keepassStatusCommand, useCase('UC066'))
