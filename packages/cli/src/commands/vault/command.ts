import { annotate, useCase } from '@mt/core'
import {
  masterKeyGenerateCommand,
  masterKeyShowPathCommand,
  masterKeyStatusCommand,
} from '../master-key.js'
import { USAGE, type VaultOptions, fail, parseArgs, resolveTargets } from './args.js'
import {
  addCommand,
  initCommand,
  listCommand,
  pathCommand,
  rmCommand,
  showCommand,
} from './entries.js'
import {
  keepassAddCommand,
  keepassInitCommand,
  keepassListCommand,
  keepassStatusCommand,
} from './keepass.js'
import {
  secretsAddCommand,
  secretsInitCommand,
  secretsKeyringCommand,
  secretsListCommand,
  secretsRekeyCommand,
  secretsRotateCommand,
  secretsStatusCommand,
} from './secrets.js'
import { vltInstallCommand, vltStatusCommand } from './vlt.js'

async function masterKeyCommandDispatch(options: VaultOptions): Promise<void> {
  const action = options.positionals[1]
  const env: NodeJS.ProcessEnv = { ...process.env }
  switch (action) {
    case 'generate':
      return masterKeyGenerateCommand(
        { path: options.path, user: options.user, force: options.force, rekey: options.rekey },
        env,
      )
    case 'status':
      return masterKeyStatusCommand(env)
    case 'show-path':
      return masterKeyShowPathCommand(env)
    default:
      return fail(
        'Usage: mt vault master-key <generate [--user] [--path <file>] [--force] [--rekey] | status | show-path>',
      )
  }
}

async function dispatch(args: string[]): Promise<void> {
  const options = parseArgs(args)
  if (options.help) {
    console.log(USAGE)
    return
  }
  const subcommand = options.positionals[0]
  if (!subcommand) {
    console.error(USAGE)
    fail('Missing vault subcommand')
  }
  const name = options.positionals[1] ?? ''
  const targets = resolveTargets(options, process.cwd(), process.env)
  switch (subcommand) {
    case 'list':
      return listCommand()
    case 'show':
      return showCommand(options, name)
    case 'add':
      return addCommand(options, name, targets)
    case 'rm':
      return rmCommand(options, name, targets)
    case 'path':
      return pathCommand(targets)
    case 'init':
      return initCommand(targets)
    case 'vlt-install':
      return vltInstallCommand()
    case 'vlt-status':
      return vltStatusCommand()
    case 'keepass-init':
      return keepassInitCommand(options)
    case 'keepass-add':
      return keepassAddCommand(options)
    case 'keepass-list':
      return keepassListCommand(options)
    case 'keepass-status':
      return keepassStatusCommand(options)
    case 'secrets-init':
      return secretsInitCommand(options)
    case 'secrets-add':
      return secretsAddCommand(options)
    case 'secrets-list':
      return secretsListCommand(options)
    case 'secrets-status':
      return secretsStatusCommand(options)
    case 'secrets-keyring':
      return secretsKeyringCommand(options)
    case 'secrets-rekey':
      return secretsRekeyCommand(options)
    case 'secrets-rotate':
      return secretsRotateCommand(options)
    case 'master-key':
      return masterKeyCommandDispatch(options)
    default:
      return fail(`Unknown vault subcommand: ${subcommand}\n\n${USAGE}`)
  }
}

/** `mt vault` — manage the gitignored vault of LLM endpoint data. */
export async function vaultCommand(args: string[]): Promise<void> {
  try {
    await dispatch(args)
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

annotate(vaultCommand, useCase('UC073'))
