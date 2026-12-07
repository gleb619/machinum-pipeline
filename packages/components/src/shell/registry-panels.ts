import { TEXT } from '../lib/contract'
import type { ViewName } from '../workspace/routes'

export type SidebarRegistryKind = 'tools' | 'waypoints' | 'filters' | 'annotations' | 'vault'

export interface SidebarRegistryCopy {
  summary: string
  searchLabel: string
  searchPlaceholder: string
  loadingText: string
  emptyText: string
}

export const SIDEBAR_REGISTRY_COPY: Record<SidebarRegistryKind, SidebarRegistryCopy> = {
  tools: {
    summary: 'Tool catalogue: searchable list of registered tools, categories and details.',
    searchLabel: 'Search tools',
    searchPlaceholder: 'Search tools…',
    loadingText: TEXT.loadingTools,
    emptyText: TEXT.noTools,
  },
  waypoints: {
    summary:
      'Every URI scheme registered by @mt/waypoint: lifestyle, source/target capability, example and docs.',
    searchLabel: 'Search waypoints',
    searchPlaceholder: 'Search waypoints…',
    loadingText: TEXT.loadingWaypoints,
    emptyText: TEXT.noWaypoints,
  },
  filters: {
    summary: 'Catalogue of filter:// names with parameters and examples.',
    searchLabel: 'Search filters',
    searchPlaceholder: 'Search filters…',
    loadingText: TEXT.loadingFilters,
    emptyText: TEXT.noFilters,
  },
  annotations: {
    summary: 'Combined registry: annotated tools, waypoints and filters from the live endpoints.',
    searchLabel: 'Search annotations',
    searchPlaceholder: 'Search annotations…',
    loadingText: 'Loading annotations...',
    emptyText: 'No annotations found.',
  },
  vault: {
    summary: 'Read-only secret inventory: backends, key names and presence.',
    searchLabel: 'Search vault',
    searchPlaceholder: 'Search vault…',
    loadingText: TEXT.loadingVault,
    emptyText: 'No secret backends registered.',
  },
}

export const SIDEBAR_REGISTRY_KINDS: Readonly<Partial<Record<ViewName, SidebarRegistryKind>>> = {
  tools: 'tools',
  waypoints: 'waypoints',
  filters: 'filters',
  annotations: 'annotations',
  vault: 'vault',
}
