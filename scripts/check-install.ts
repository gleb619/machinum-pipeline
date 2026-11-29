#!/usr/bin/env tsx
/**
 * Install freshness preflight (`pnpm check:install`).
 *
 * Fails fast when `node_modules` no longer matches the lockfile (e.g. right after
 * merging a branch that added dependencies): `pnpm-lock.yaml` is compared byte-for-byte
 * with the copy pnpm keeps at `node_modules/.pnpm/lock.yaml`, and
 * `node_modules/.modules.yaml` must exist. Exits 1 with an install hint instead of a
 * deep Rollup/tsc error deep inside the build.
 *
 * Usage: tsx scripts/check-install.ts [projectRoot]   (default: repo root)
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const STALE_MESSAGE = 'node_modules is stale — run pnpm install'

/** Returns the stale reason, or null when the install is in sync. */
export function checkInstall(root: string): string | null {
  const modulesDir = join(root, 'node_modules')
  const modulesYaml = join(modulesDir, '.modules.yaml')
  const installedLock = join(modulesDir, '.pnpm', 'lock.yaml')
  const lockfile = join(root, 'pnpm-lock.yaml')

  if (!existsSync(modulesYaml)) {
    return STALE_MESSAGE
  }
  if (!existsSync(installedLock)) {
    return STALE_MESSAGE
  }
  if (readFileSync(lockfile, 'utf8') !== readFileSync(installedLock, 'utf8')) {
    return STALE_MESSAGE
  }
  return null
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === __filename) {
  const root = resolve(process.argv[2] ?? join(__dirname, '..'))
  const reason = checkInstall(root)
  if (reason !== null) {
    console.error(reason)
    process.exit(1)
  }
}
