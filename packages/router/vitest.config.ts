import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    globals: true,
    // Never read the developer's real vault in tests; vault tests point MT_VAULT at a temp dir.
    // MT_ROUTER_TOKEN is part of the router config: a developer shell that exports it would turn
    // every keyless test into a 401. The guard tests set it explicitly per case.
    env: {
      MT_VAULT: '/nonexistent/mt-router-test-vault.json',
      MT_ROUTER_VAULT_POLL_MS: '0',
      MT_ROUTER_TOKEN: '',
    },
    watch: false,
    bail: 1,
  },
})
