import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globals: true,
    watch: false,
    bail: 1,
  },
})
