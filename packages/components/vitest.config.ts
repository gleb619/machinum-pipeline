import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'
import { resourceCaps } from '../../vitest.shared'

// Test environments: pure-logic suites run in `node` (default); suites that mount components
// or touch DOM APIs (localStorage, document, navigator) run in `happy-dom`. jsdom is only
// kept where happy-dom changes asserted behaviour (see the jsdom globs below).
const happyDom = [
  'src/App*.test.ts',
  'src/components/**',
  // panes: component mounts + editor-theme (document.documentElement dataset)
  'src/panes/Editor*.test.ts',
  'src/panes/ExplainPanel.test.ts',
  'src/panes/GraphPane*.test.ts',
  'src/panes/GraphRunDialog.test.ts',
  'src/panes/InspectPanel.test.ts',
  'src/panes/JsonInputEditor.test.ts',
  'src/panes/MarkdownLog.test.ts',
  'src/panes/RunDrawer.test.ts',
  'src/panes/editor-theme.test.ts',
  // shell: component mounts + keymap (createElement/dispatchEvent); persist tests are pure
  'src/shell/S*.test.ts',
  'src/shell/TabStrip.test.ts',
  'src/shell/Toolbar.test.ts',
  'src/shell/WorkspaceHeader.test.ts',
  'src/shell/keymap.test.ts',
  'src/views/**',
  'src/lib/api.test.ts',
  'src/lib/drawer-size.test.ts',
  'src/lib/list-cache.test.ts',
  'src/lib/online.test.ts',
  'src/lib/tool-run-cache.test.ts',
  'src/lib/ui-settings-context.test.ts',
  'src/lib/view-mode.test.ts',
  'src/lib/transport/live.test.ts',
  'src/theme.test.ts',
]

// - notifications: happy-dom always exposes navigator.clipboard, so the "clipboard
//   unavailable" case never fires.
// - App*: App.actions asserts a phased data-attribute flip that happy-dom does not flush.
const jsdom = ['src/lib/notifications.test.ts', 'src/App.actions.test.ts']

export default defineConfig({
  plugins: [vue()],
  test: {
    ...resourceCaps,
    environment: 'node',
    environmentMatchGlobs: [
      ...jsdom.map((pattern) => [pattern, 'jsdom'] as const),
      ...happyDom.map((pattern) => [pattern, 'happy-dom'] as const),
    ],
    include: ['src/**/*.test.ts'],
    watch: false,
    bail: 1,
  },
})
