import { registeredSecretPrefixes } from '@mt/core'
import { describe, expect, it } from 'vitest'

/**
 * `@mt/plugins` owns the `vlt:` / `keepass:` secret backends; core resolves those refs only through
 * its registry, so a process that loads a vault must import the package once at its entry point or
 * the refs silently stay unresolved. The CLI entry is that place for every `mt` command.
 */
describe('secret backends (architectural)', () => {
  it('the CLI entry registers the vlt:/keepass: resolvers', async () => {
    await import('../src/index.js')
    expect(registeredSecretPrefixes().sort()).toEqual(['keepass:', 'vlt:'])
  })
})
