import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Tests spawn real `mt run` children (node + tsx cold start); 60s keeps headroom under
    // shared-box load without masking hangs (helpers.run enforces its own per-run timeout).
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    watch: false,
    bail: 1,
  },
})
