import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    // tests-e2e/ drives a real Chrome and runs only through `pnpm test:chrome`.
    include: ['tests/**/*.test.ts'],
    globals: true,
    watch: false,
    bail: 1,
  },
})
