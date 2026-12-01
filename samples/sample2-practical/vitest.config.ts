import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Tests spawn real `mt run` subprocesses (helpers.run allows up to 120s); the vitest
    // limit must not abort them first when the machine is under parallel build/test load.
    testTimeout: 120_000,
    hookTimeout: 30_000,
    fileParallelism: false,
    watch: false,
    bail: 1,
  },
})
