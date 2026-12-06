import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The container entrypoints seed the `agent` vault entry once (docker/seed-agent-vault.sh):
 * provider + default model, no key. The endpoint comes from MT_OLLAMA_URL, so the script
 * never writes a secret. These tests drive the script with a fake `mt` command.
 */

const rootDir = resolve(import.meta.dirname, '..')
const seedScript = join(rootDir, 'docker', 'seed-agent-vault.sh')

const FAKE_MT = `#!/bin/sh
echo "$@" >> "$MT_FAKE_LOG"
if [ "$1" = "vault" ] && [ "$2" = "show" ]; then
  [ -n "\${MT_FAKE_HAS_ENTRY:-}" ] && exit 0
  exit 1
fi
exit 0
`

const DRIVER = `#!/bin/sh
. "$1"
shift
seed_agent_vault "$@"
`

const ENABLED_DRIVER = `#!/bin/sh
. "$1"
shift
if agent_enabled "$@"; then echo yes; else echo no; fi
`

interface Run {
  log: string
  stdout: string
  stderr: string
  fake: string
}

const SEED_SCRIPT_ENV_VARS = ['MT_OLLAMA_URL', 'MT_OLLAMA_MODEL', 'MT_AGENT_VAULT', 'MT_AGENT_WEB']

/** Runs a driver script against the seed script with a fake `mt` command. */
function runScript(
  script: string,
  env: Record<string, string>,
  cli: (fake: string) => string[] = (fake) => [fake],
): Run {
  const dir = mkdtempSync(join(tmpdir(), 'mt-seed-vault-'))
  const log = join(dir, 'calls.log')
  const fake = join(dir, 'mt')
  const driver = join(dir, 'driver.sh')
  writeFileSync(fake, FAKE_MT, { mode: 0o755 })
  writeFileSync(driver, script, { mode: 0o755 })
  let stdout = ''
  let stderr = ''
  const inherited = { ...process.env }
  for (const name of SEED_SCRIPT_ENV_VARS) delete inherited[name]
  const result = spawnSync('sh', [driver, seedScript, ...cli(fake)], {
    env: { ...inherited, MT_FAKE_LOG: log, ...env },
    encoding: 'utf8',
  })
  stdout = result.stdout ?? ''
  stderr = result.stderr ?? ''
  return { log: existsSync(log) ? readFileSync(log, 'utf8') : '', stdout, stderr, fake }
}

describe('docker/seed-agent-vault.sh', () => {
  it('creates the agent entry when it is missing', () => {
    const { log } = runScript(DRIVER, {})
    expect(log.trim()).toBe(
      'vault show agent\nvault add agent --user --provider ollama --default-model deepseek-v4.1-flash:cloud',
    )
  })

  it('leaves an existing entry alone', () => {
    const { log } = runScript(DRIVER, { MT_FAKE_HAS_ENTRY: '1' })
    expect(log).toBe('vault show agent\n')
  })

  it('honours MT_AGENT_VAULT and MT_OLLAMA_MODEL', () => {
    const { log } = runScript(DRIVER, {
      MT_AGENT_VAULT: 'book',
      MT_OLLAMA_MODEL: 'llama3.1:8b',
    })
    expect(log.trim()).toBe(
      'vault show book\nvault add book --user --provider ollama --default-model llama3.1:8b',
    )
  })

  it('passes the cli command through (Node CLI in the dev container)', () => {
    const { log } = runScript(DRIVER, {}, (fake) => ['sh', fake])
    expect(log.trim()).toBe(
      'vault show agent\nvault add agent --user --provider ollama --default-model deepseek-v4.1-flash:cloud',
    )
  })

  it('warns instead of failing when the entry cannot be created', () => {
    const { stderr } = runScript(DRIVER, {}, () => ['/nonexistent/mt'])
    expect(stderr).toContain('could not create the vault entry')
  })
})

describe('docker/seed-agent-vault.sh agent_enabled', () => {
  it('is on for MT_AGENT_WEB=1 (the compose default)', () => {
    expect(runScript(ENABLED_DRIVER, { MT_AGENT_WEB: '1' }).stdout.trim()).toBe('yes')
  })

  it('is on for MT_AGENT_WEB=true', () => {
    expect(runScript(ENABLED_DRIVER, { MT_AGENT_WEB: 'true' }).stdout.trim()).toBe('yes')
  })

  it('is off without MT_AGENT_WEB', () => {
    expect(runScript(ENABLED_DRIVER, {}).stdout.trim()).toBe('no')
  })

  it('is off for MT_AGENT_WEB=0', () => {
    expect(runScript(ENABLED_DRIVER, { MT_AGENT_WEB: '0' }).stdout.trim()).toBe('no')
  })

  it('is on for the `agent` command', () => {
    expect(runScript(ENABLED_DRIVER, {}, () => ['agent']).stdout.trim()).toBe('yes')
  })
})
