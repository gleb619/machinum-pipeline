import { createApp } from 'vue'
import App from './App.vue'
import { HOST_KEY } from './host/host'
import { httpHost } from './host/http-host'
import { registerAppShell } from './lib/offline'
import { installProjectHeader, projectFromPath, setActiveProject } from './lib/project'
import { registerServiceWorker } from './lib/pwa'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import './styles/tokens.scss'
import './style.css'
import 'splitpanes/dist/splitpanes.css'
import './shell/shell.css'

// `/mt/p/<project>/#/...` selects a sibling project before the app boots; every API request
// carries the id as a header while the fragment stays the workspace route.
setActiveProject(projectFromPath(window.location.pathname))
installProjectHeader()
registerAppShell()

createApp(App).provide(HOST_KEY, httpHost).mount('#app')
// Production builds only; see lib/pwa.ts for the scope rules behind the /mt gateway.
registerServiceWorker()
