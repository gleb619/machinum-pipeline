import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    globals: true,
    // Backend-booting tests and the sample2 pipeline scan exceed the 5 s default under host load;
    // 20 s gives the merge gate headroom while a genuinely stuck test still fails.
    testTimeout: 20_000,
    // Never read the developer's real vault in tests; router tests point MT_HOME at a temp dir.
    // MT_SERVE_TOKEN: a token exported on the developer machine would 401 every /api/* call below;
    // the token-guard tests set it themselves inside the test body.
    env: {
      MT_VAULT: '/nonexistent/mt-webui-test-vault.json',
      MT_ROUTER_VAULT: 'false',
      MT_ROUTER_VAULT_POLL_MS: '0',
      MT_SERVE_TOKEN: '',
    },
    watch: false,
    bail: 1,
  },
})
