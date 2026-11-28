import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // tests-e2e/ drives a real Chrome and runs only through `pnpm test:chrome`.
    include: ['tests/**/*.test.ts'],
    globals: true,
    watch: false,
    bail: 1,
  },
})
