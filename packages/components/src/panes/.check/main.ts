import { createApp, h } from 'vue'
import EditorPane from '../EditorPane.vue'

createApp({ render: () => h(EditorPane, { declared: 'pipelines/a.ts', active: true }) }).mount(
  '#app',
)
