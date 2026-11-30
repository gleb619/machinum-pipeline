/**
 * Copy for the registry sidebar panels (layout.md §10.2 follow-up).
 *
 * Each stub names the kanban task that will replace it, so the sidebar panel and the view both
 * point at the same source of truth instead of drifting apart. `live` marks the screens that are
 * already implemented (tools, T376): their panel copy stays, the view no longer renders a stub.
 */

export type RegistryName =
  | 'tools'
  | 'waypoints'
  | 'filters'
  | 'annotations'
  | 'vault'
  | 'skill'
  | 'mcp'

export interface RegistryStub {
  taskId: string
  summary: string
  bullets: string[]
  /** True when the screen itself is implemented and only this sidebar copy still points at it. */
  live?: boolean
}

export const REGISTRY_STUBS: Record<RegistryName, RegistryStub> = {
  tools: {
    taskId: 'T376',
    live: true,
    summary: 'Tool catalogue: searchable list of registered tools, categories and details.',
    bullets: [
      'Search by name, description, category or pipeline.',
      'Category chips from the category() annotations.',
      'Detail pane with args, flags and the pipelines that use the tool.',
    ],
  },
  waypoints: {
    taskId: 'T377',
    summary: 'URI-scheme registry covering sources, targets and their capabilities.',
    bullets: [
      'Scheme, lifestyle and source/target capability.',
      'Parameters and example URIs.',
      'Links to docs/steering/waypoint.md and samples.',
    ],
  },
  filters: {
    taskId: 'T378',
    live: true,
    summary: 'Catalogue of filter:// names with parameters and examples.',
    bullets: [
      'Search by name, description, parameter or pipeline.',
      'Origin chips: code registry, alias, mt.json.',
      'Detail pane with the parameter table and copyable examples.',
    ],
  },
  annotations: {
    taskId: 'T404',
    summary:
      'Cross-object annotation registry: searchable tools, waypoints, use cases and filters.',
    bullets: [
      'One search field across every annotated object.',
      'Tag chips narrow the registry by object kind.',
      'Annotation details open from the shared stub card.',
    ],
  },
  vault: {
    taskId: 'T379',
    summary: 'Read-only secret inventory: backends, key names and presence.',
    bullets: [
      'Registered backends: vlt:, keepass: and secrets:.',
      'Key names only; values stay masked.',
      'Presence check without reading secrets.',
    ],
  },
  skill: {
    taskId: 'T380',
    summary: 'Rendered docs/SKILL.md, install targets and drift status.',
    bullets: [
      'Current skill version and date.',
      'Install targets for Codex and Claude.',
      'Drift test status against the CLI.',
    ],
  },
  mcp: {
    taskId: 'T381',
    summary: 'MCP transports, exposed tools/resources/prompts and a client snippet.',
    bullets: [
      'stdio and HTTP transports.',
      'Exposed tools, resources and prompts.',
      'Copyable client configuration snippet.',
    ],
  },
}
