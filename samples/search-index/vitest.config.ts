import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    watch: false,
    bail: 1,
  },
})
