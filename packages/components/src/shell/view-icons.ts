/**
 * One icon per rail screen, shared by the sidebar and the tab strip so a `view:` tab always
 * shows the same glyph as its rail entry.
 */

import type { ViewName } from '../workspace/routes'
import type { IconName } from './icons'

export const VIEW_ICONS: Readonly<Record<ViewName, IconName>> = {
  info: 'info',
  pipelines: 'list',
  runs: 'run',
  router: 'router',
  workers: 'workers',
  tools: 'tools',
  waypoints: 'waypoints',
  filters: 'filters',
  annotations: 'skill',
  vault: 'vault',
  skill: 'skill',
  mcp: 'mcp',
  settings: 'settings',
}
