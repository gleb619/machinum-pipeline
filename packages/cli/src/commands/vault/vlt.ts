import { execFileSync } from 'node:child_process'
import { annotate, useCase } from '@mt/core'
import { findVlt, installVlt } from '@mt/plugins'

/** Probe `vlt --version` (falling back to `vlt version`); undefined when it fails. */
function vltVersion(binary: string): string | undefined {
  for (const flag of ['--version', 'version']) {
    try {
      const out = execFileSync(binary, [flag], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 10_000,
      })
      const line = out.trim().split('\n')[0]?.trim()
      if (line) return line
    } catch {
      // try the next invocation shape
    }
  }
  return undefined
}

annotate(vltVersion, useCase('UC073'))

export async function vltInstallCommand(): Promise<void> {
  const installed = await installVlt()
  console.log(`Installed vlt to ${installed}`)
  const version = vltVersion(installed)
  console.log(`  version: ${version ?? 'unknown (vlt --version failed)'}`)
}

annotate(vltInstallCommand, useCase('UC073'))

export async function vltStatusCommand(): Promise<void> {
  const binary = await findVlt()
  if (!binary) {
    console.log('vlt: not found')
    console.log('  Install with: mt vault vlt-install')
    console.log(
      '  or: curl -sSL https://raw.githubusercontent.com/ladzaretti/vlt-cli/main/install.sh | bash',
    )
    return
  }
  console.log(`vlt: found at ${binary}`)
  const version = vltVersion(binary)
  if (version) console.log(`  version: ${version}`)
  // Probe the session without printing anything the vault holds (names or values).
  try {
    execFileSync(binary, ['find'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    })
    console.log('  session: active (vault unlocked)')
  } catch {
    console.log('  session: locked or expired — run `vlt login` and retry')
  }
}

annotate(vltStatusCommand, useCase('UC073'))
