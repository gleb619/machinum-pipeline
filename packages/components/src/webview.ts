import { createApp } from 'vue'
import App from './App.vue'
import { HOST_KEY } from './host/host'
import { createVscodeHost } from './host/vscode-host'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import './styles/tokens.scss'
import './style.css'
import 'splitpanes/dist/splitpanes.css'
import './shell/shell.css'

document.documentElement.dataset.host = 'vscode'

createApp(App).provide(HOST_KEY, createVscodeHost()).mount('#app')
