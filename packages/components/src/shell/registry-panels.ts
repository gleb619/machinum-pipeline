import { TEXT } from '../lib/contract'
import type { ViewName } from '../workspace/routes'

export type SidebarRegistryKind = 'tools' | 'waypoints' | 'filters' | 'annotations' | 'vault'

export interface SidebarRegistryCopy {
  summary: string
  searchLabel: string
  searchPlaceholder: string
  loadingText: string
  emptyText: string
  /** Cause-specific hint appended to `emptyText` so an empty panel names the failing input. */
  emptyHint: string
}

export const SIDEBAR_REGISTRY_COPY: Record<SidebarRegistryKind, SidebarRegistryCopy> = {
  tools: {
    summary: 'Tool catalogue: searchable list of registered tools, categories and details.',
    searchLabel: 'Search tools',
    searchPlaceholder: 'Search tools…',
    loadingText: TEXT.loadingTools,
    emptyText: TEXT.noTools,
    emptyHint:
      'No mt.json project, no declared pipelines, or none of the declared pipelines use a tool.',
  },
  waypoints: {
    summary:
      'Every URI scheme registered by @mt/waypoint: lifestyle, source/target capability, example and docs.',
    searchLabel: 'Search waypoints',
    searchPlaceholder: 'Search waypoints…',
    loadingText: TEXT.loadingWaypoints,
    emptyText: TEXT.noWaypoints,
    emptyHint: 'The waypoint table is empty; import @mt/waypoint in the served process.',
  },
  filters: {
    summary: 'Catalogue of filter:// names with parameters and examples.',
    searchLabel: 'Search filters',
    searchPlaceholder: 'Search filters…',
    loadingText: TEXT.loadingFilters,
    emptyText: TEXT.noFilters,
    emptyHint: '@mt/filters is not loaded, or no declared pipeline uses a filter.',
  },
  annotations: {
    summary: 'Generated registry: annotated tools, waypoints, use cases, categories and filters.',
    searchLabel: 'Search annotations',
    searchPlaceholder: 'Search annotations…',
    loadingText: TEXT.loadingAnnotations,
    emptyText: 'No annotations found.',
    emptyHint: 'Run `pnpm annotations:manifest` and rebuild the served process.',
  },
  vault: {
    summary: 'Read-only secret inventory: backends, key names and presence.',
    searchLabel: 'Search vault',
    searchPlaceholder: 'Search vault…',
    loadingText: TEXT.loadingVault,
    emptyText: 'No secret backends registered.',
    emptyHint: '',
  },
}

export const SIDEBAR_REGISTRY_KINDS: Readonly<Partial<Record<ViewName, SidebarRegistryKind>>> = {
  tools: 'tools',
  waypoints: 'waypoints',
  filters: 'filters',
  annotations: 'annotations',
  vault: 'vault',
}
