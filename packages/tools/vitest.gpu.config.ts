import { defineConfig } from 'vitest/config'

/**
 * GPU integration tests (`tests/it`): run against the real ollama server at
 * `MT_OLLAMA_URL`. Never part of `pnpm test` — invoke with `pnpm test:gpu`.
 */
export default defineConfig({
  test: {
    include: ['tests/it/**/*.it.test.ts'],
    testTimeout: 30_000,
    watch: false,
    bail: 1,
  },
})
