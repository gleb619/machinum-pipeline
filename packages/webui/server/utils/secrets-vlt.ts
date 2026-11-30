import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Key names from `vlt find` (T379). The command prints `ID  NAME  LABELS`; values never appear,
 * so this is safe to run for the read-only Vault inventory. A locked/expired session rejects and
 * the caller turns it into a card warning.
 */
export function listVltNames(binary: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      ['find'],
      {
        env: { ...env, VLT_CONFIG_PATH: env.VLT_CONFIG_PATH ?? join(homedir(), '.vlt.toml') },
        timeout: 5_000,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error('vlt find failed'))
          return
        }
        resolve(parseVltFind(stdout))
      },
    )
  })
}

export function parseVltFind(stdout: string): string[] {
  const names = new Set<string>()
  for (const line of stdout.split(/\r?\n/)) {
    if (line.trim() === '' || /^ID\s+NAME\s+LABELS/.test(line)) continue
    const columns = line.trim().split(/\s{2,}/)
    const name = columns[1]?.trim() ?? /^\s*\d+\s+(.+)$/.exec(line)?.[1]?.trim()
    if (name !== undefined && name !== '') names.add(name)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}
