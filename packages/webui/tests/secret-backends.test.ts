import { registeredSecretPrefixes } from '@mt/core'
import { describe, expect, it } from 'vitest'

/**
 * `mt serve` starts runs and reads vault secret refs in its own process, so the standalone backend
 * entry registers the optional `vlt:` / `keepass:` backends from `@mt/plugins`. API routes reach the
 * vault through `loadGlobalContext`, which only resolves prefixes present in the core registry.
 */
describe('secret backends (architectural)', () => {
  it('the standalone backend entry registers the vlt:/keepass: resolvers', async () => {
    await import('../server/standalone.js')
    expect(registeredSecretPrefixes().sort()).toEqual(['keepass:', 'vlt:'])
  })
})
