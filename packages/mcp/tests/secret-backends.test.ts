import { registeredSecretPrefixes } from '@mt/core'
import { describe, expect, it } from 'vitest'

/**
 * `mt mcp` starts its own process and loads the project vault (`loadGlobalContext`), so the stdio
 * server entry registers the optional `vlt:` / `keepass:` backends from `@mt/plugins` the same way
 * the CLI does. Without it a vault ref passes through unresolved and the run fails on `resolveVaultRef`.
 */
describe('secret backends (architectural)', () => {
  it('the MCP server entry registers the vlt:/keepass: resolvers', async () => {
    await import('../src/server.js')
    expect(registeredSecretPrefixes().sort()).toEqual(['keepass:', 'vlt:'])
  })
})
