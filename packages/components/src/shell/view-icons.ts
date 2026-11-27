/**
 * One icon per rail screen, shared by the sidebar and the tab strip so a `view:` tab always
 * shows the same glyph as its rail entry.
 */

import type { ViewName } from '../workspace/routes'
import { ICONS, type IconName } from './icons'

export const VIEW_ICONS: Readonly<Record<ViewName, IconName>> = {
  explorer: 'document',
  info: 'info',
  pipelines: 'list',
  runs: 'run',
  // Scripts is a terminal; the shared set has no shell glyph yet, so a local outline below.
  scripts: 'run',
  router: 'router',
  workers: 'workers',
  tools: 'tools',
  waypoints: 'waypoints',
  filters: 'filters',
  annotations: 'skill',
  // Lab is a local outline (below); the shared set has no beaker yet, so `VIEW_ICONS` keeps a
  // valid fallback for consumers that index this map directly (TabStrip).
  lab: 'tools',
  vault: 'vault',
  skill: 'skill',
  mcp: 'mcp',
  settings: 'settings',
}

/** Local view icons that are not part of the shared shell set yet. */
export const LOCAL_VIEW_ICONS: Readonly<Partial<Record<ViewName, readonly string[]>>> = {
  explorer: [
    'M1.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1z',
    'M1.5 6.5h13',
  ],
  scripts: ['M2.5 4.5h11v7h-11z', 'M5 7 6.5 8.5 5 10', 'M8 10h3'],
  lab: [
    'M6.5 2.5h3',
    'M7 2.5v3.4L3.85 11.6a1.1 1.1 0 0 0 .92 1.7h6.46a1.1 1.1 0 0 0 .92-1.7L9 5.9V2.5',
    'M5.6 9.5h4.8',
  ],
}

/** Path data for a rail/tab icon, preferring a local icon over the shared set. */
export function viewIconPaths(name: ViewName): readonly string[] {
  return LOCAL_VIEW_ICONS[name] ?? ICONS[VIEW_ICONS[name]]
}
