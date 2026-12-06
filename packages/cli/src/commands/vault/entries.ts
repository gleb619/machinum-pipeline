import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addEntry,
  annotate,
  assertNoPlaintextEntries,
  defaultSecretStorePath,
  emptyVault,
  getSecret,
  isSecretRef,
  loadVault,
  maskVault,
  removeEntry,
  saveVault,
  setSecret,
  useCase,
} from '@mt/core'
import type { VaultEntry } from '@mt/core'
import { VAULT_IGNORE_PATTERNS, ensureIgnorePatterns } from '../../utils/gitignore.js'
import {
  type VaultOptions,
  type VaultTargets,
  fail,
  loadSingle,
  unknownEntryMessage,
} from './args.js'
import { buildEntry } from './prompts.js'
import { secretsEnv } from './secrets.js'

export async function listCommand(): Promise<void> {
  const vault = await loadVault(process.cwd(), process.env, { resolveRefs: false })
  assertNoPlaintextEntries(vault)
  const names = Object.keys(vault.entries).sort()
  if (names.length === 0) {
    console.log('Vault is empty. Add an entry with: mt vault add <name> --provider <provider>')
    return
  }
  const rows = names.map((name) => {
    const entry = vault.entries[name] as VaultEntry
    return {
      name,
      provider: entry.provider,
      baseUrl: entry.baseUrl ?? '-',
      models: entry.models?.length ?? 0,
    }
  })
  const nameWidth = Math.max(4, ...rows.map((row) => row.name.length))
  const providerWidth = Math.max(8, ...rows.map((row) => row.provider.length))
  const urlWidth = Math.max(7, ...rows.map((row) => row.baseUrl.length))
  for (const row of rows) {
    const models = `${row.models} model${row.models === 1 ? '' : 's'}`
    console.log(
      `${row.name.padEnd(nameWidth)}  ${row.provider.padEnd(providerWidth)}  ${row.baseUrl.padEnd(urlWidth)}  ${models}`,
    )
  }
}

annotate(listCommand, useCase('UC073'))

export async function showCommand(options: VaultOptions, name: string): Promise<void> {
  if (!name) fail('Usage: mt vault show <name>')
  const vault = await loadVault(process.cwd(), process.env, { resolveRefs: false })
  assertNoPlaintextEntries(vault)
  const entry = vault.entries[name]
  if (!entry) fail(unknownEntryMessage(name, vault))
  const shown = options.reveal
    ? entry
    : (maskVault({ version: 1, entries: { [name]: entry } }).entries[name] as VaultEntry)
  console.log(JSON.stringify(shown, null, 2))
}

annotate(showCommand, useCase('UC073'))

export async function addCommand(
  options: VaultOptions,
  name: string,
  targets: VaultTargets,
): Promise<void> {
  if (!name) fail('Usage: mt vault add <name> [--provider <provider>] [--base-url <url>] ...')
  if (name.includes('/')) {
    fail(`Invalid entry name "${name}": names must be non-empty and contain no "/"`)
  }
  const entry = await buildEntry(options)
  const target = targets.write
  const existing = await loadSingle(target, process.env)
  if (existing.entries[name] && !options.force) {
    fail(`Entry "${name}" already exists in ${target} (use --force to overwrite)`)
  }
  const env = secretsEnv(options)
  const stored = await moveKeysToSecretStore(name, entry, options.force, env)
  await saveVault(target, addEntry(existing, name, entry))
  console.log(`Added entry "${name}" to ${target}`)
  if (entry.apiKey) console.log(`  apiKey: ${entry.apiKey}`)
  if (entry.apiKeys?.length) console.log(`  apiKeys: ${entry.apiKeys.join(', ')}`)
  if (stored > 0) {
    console.log(
      `  ${stored} key${stored === 1 ? '' : 's'} stored in ${defaultSecretStorePath(env)}`,
    )
  }
}

annotate(addCommand, useCase('UC068'))

/**
 * Replace every plaintext key of `entry` with an `secrets:<name>` ref, storing the value in the
 * secrets store (`<entry>` for `apiKey`, `<entry>-<n>` for `apiKeys[n-1]`). Returns the number
 * of keys moved. Secret values never reach output or errors.
 */
async function moveKeysToSecretStore(
  entryName: string,
  entry: VaultEntry,
  force: boolean,
  env: NodeJS.ProcessEnv,
): Promise<number> {
  let moved = 0
  const store = async (secretName: string, value: string): Promise<string> => {
    if (isSecretRef(value)) return value
    const existing = await getSecret(secretName, env).catch(() => undefined)
    if (existing?.secret !== value) {
      if (existing && !force) {
        fail(
          `Secrets store already has a different secret "${secretName}" (use --force to overwrite, or pass --api-key secrets:<other-name>)`,
        )
      }
      await setSecret({ name: secretName, secret: value }, { overwrite: true }, env)
    }
    moved++
    return `secrets:${secretName}`
  }
  if (entry.apiKey !== undefined) entry.apiKey = await store(entryName, entry.apiKey)
  if (entry.apiKeys !== undefined) {
    const refs: string[] = []
    for (const [i, key] of entry.apiKeys.entries())
      refs.push(await store(`${entryName}-${i + 1}`, key))
    entry.apiKeys = refs
  }
  return moved
}

annotate(moveKeysToSecretStore, useCase('UC069'))

export async function rmCommand(
  options: VaultOptions,
  name: string,
  targets: VaultTargets,
): Promise<void> {
  if (!name) fail('Usage: mt vault rm <name>')
  const candidates = process.env.MT_VAULT
    ? [resolve(process.env.MT_VAULT)]
    : options.user
      ? [targets.user]
      : [targets.project, targets.user]
  for (const candidate of candidates) {
    const vault = await loadSingle(candidate, process.env)
    if (!vault.entries[name]) continue
    await saveVault(candidate, removeEntry(vault, name))
    console.log(`Removed entry "${name}" from ${candidate}`)
    return
  }
  const merged = await loadVault(process.cwd(), process.env)
  fail(unknownEntryMessage(name, merged))
}

annotate(rmCommand, useCase('UC073'))

export async function pathCommand(targets: VaultTargets): Promise<void> {
  const label = (path: string): string => {
    if (path === targets.user) return 'user'
    if (path === targets.project) return 'project'
    return 'vault'
  }
  const labelWidth = Math.max(5, ...targets.read.map((path) => label(path).length))
  for (const path of targets.read) {
    const state = existsSync(path) ? 'exists' : 'missing'
    console.log(`${label(path).padEnd(labelWidth)}  ${path}  ${state}`)
  }
}

annotate(pathCommand, useCase('UC073'))

export async function initCommand(targets: VaultTargets): Promise<void> {
  if (existsSync(targets.write)) {
    console.log(`Vault already exists: ${targets.write}`)
    return
  }
  await saveVault(targets.write, emptyVault())
  console.log(`Created ${targets.write}`)
  if (targets.write === targets.project) {
    const ignored = await ensureIgnorePatterns(process.cwd(), VAULT_IGNORE_PATTERNS)
    if (ignored.length > 0) console.log(`Added to .gitignore: ${ignored.join(', ')}`)
  }
}

annotate(initCommand, useCase('UC073'))
