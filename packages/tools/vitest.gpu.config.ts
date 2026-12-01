import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

/**
 * GPU integration tests (`tests/it`): run against the real ollama server at
 * `MT_OLLAMA_URL`. Never part of `pnpm test` — invoke with `pnpm test:gpu`.
 */
export default defineConfig({
  test: {
    ...resourceCaps,
    include: ['tests/it/**/*.it.test.ts'],
    // A cold chat on the GPU server takes ~80 s (model reload); the globalSetup warmup keeps
    // the model in VRAM so chats are warm, but the ceiling must survive a cold request.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    globalSetup: ['tests/it/global-setup.ts'],
    watch: false,
    bail: 1,
  },
})
