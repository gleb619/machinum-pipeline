import { defineConfig } from 'vitest/config'
import { resourceCaps } from './vitest.shared'

export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['scripts/**/*.test.ts'],
    environment: 'node',
    watch: false,
    bail: 1,
  },
})
