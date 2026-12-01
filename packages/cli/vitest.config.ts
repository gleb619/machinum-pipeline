import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

export default defineConfig({
  resolve: {
    alias: {
      '@mt/core': resolve(import.meta.dirname, '../core/src'),
      '@mt/common': resolve(import.meta.dirname, '../common/src'),
      '@mt/filters': resolve(import.meta.dirname, '../filters/src'),
      '@mt/core/engine/git-worktree-source.js': resolve(
        import.meta.dirname,
        '../core/src/engine/git-worktree-source.ts',
      ),
      '@mt/waypoint': resolve(import.meta.dirname, '../waypoint/src'),
      '@mt/tools': resolve(import.meta.dirname, '../tools/src'),
    },
  },
  test: {
    ...resourceCaps,
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Never merge the developer machine's user-level vault into tmp projects:
    // a plaintext key there fails validation and breaks unrelated tests.
    env: {
      MT_VAULT: '/nonexistent/mt-cli-test-vault.json',
    },
    watch: false,
    bail: 1,
  },
  coverage: {
    include: ['src/**/*.ts'],
    exclude: ['tests/**/*.test.ts'],
  },
})
