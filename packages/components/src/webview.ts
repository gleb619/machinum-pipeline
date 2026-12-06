import { createApp, h, ref } from 'vue'
import App from './App.vue'
import type { StepLocation } from './graph/nodes'
import { HOST_KEY } from './host/host'
import { createVscodeHost } from './host/vscode-host'
import GraphPane from './panes/GraphPane.vue'
import type { GraphPaneHandle } from './panes/types'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import './styles/tokens.scss'
import './style.css'
import 'splitpanes/dist/splitpanes.css'
import './shell/shell.css'

document.documentElement.dataset.host = 'vscode'

const host = createVscodeHost()
const boot = document.body?.dataset ?? {}

if (boot.view === 'graph') {
  const declared = ref<string | null>(boot.declared ?? null)
  const pane = ref<GraphPaneHandle | null>(null)

  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { kind?: string; declared?: string } | null
    if (data?.kind === 'openGraph' && typeof data.declared === 'string') {
      declared.value = data.declared
    }
    if (data?.kind === 'refreshGraph') void pane.value?.reload()
  })

  const GraphRoot = {
    render: () =>
      h(GraphPane, {
        // Mounting is loading (S8, T471): another pipeline remounts the pane, which loads on mount.
        key: declared.value ?? '',
        ref: (value: unknown) => {
          pane.value = value as GraphPaneHandle | null
        },
        declared: declared.value,
        onSelectStep: (loc: StepLocation) =>
          host.revealLine(loc.file ?? declared.value ?? '', loc.line),
      }),
  }

  createApp(GraphRoot).provide(HOST_KEY, host).mount('#app')
} else {
  createApp(App).provide(HOST_KEY, host).mount('#app')
}
