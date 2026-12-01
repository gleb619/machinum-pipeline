import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  resolve: {
    alias: {
      '@mt/core': resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    watch: false,
    bail: 1,
    env: {
      MT_LOCK_IGNORE: '1',
    },
  },
  coverage: {
    include: ['src/**/*.ts'],
    exclude: ['tests/**/*.test.ts'],
    reporter: ['text', 'lcov'],
    thresholds: {
      statements: 88,
      branches: 82,
      functions: 91,
      lines: 88,
    },
  },
})
