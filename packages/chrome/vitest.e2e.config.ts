import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

/**
 * Chrome extension e2e (`tests-e2e`): a real Chrome with the unpacked extension, so it is
 * never part of `pnpm test` — invoke it with `pnpm test:chrome`. The suite skips itself with
 * a printed reason when Chrome, `playwright-core` or `dist/` is missing.
 */
export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests-e2e/**/*.e2e.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // One browser session per file, launched in beforeAll; parallel files would fight over Chrome.
    fileParallelism: false,
    watch: false,
    bail: 1,
  },
})
