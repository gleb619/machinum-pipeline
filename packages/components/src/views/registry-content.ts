/**
 * Copy for the registry sidebar panels (layout.md §10.2 follow-up).
 *
 * Each stub names the kanban task that will replace it, so the sidebar panel and the view both
 * point at the same source of truth instead of drifting apart. `live` marks a screen that is
 * already implemented: its panel copy stays, the view no longer renders a stub.
 */

export type RegistryName = 'tools' | 'filters' | 'annotations' | 'vault' | 'skill' | 'mcp'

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
    live: true,
    summary:
      'Generated annotation registry: searchable tools, waypoints, use cases, categories and filters.',
    bullets: [
      'One search field over id, name, category and reference.',
      'Kind chips narrow the registry and carry live counts.',
      'Rows come from GET /api/annotations, never from a combined catalogue.',
    ],
  },
  vault: {
    taskId: 'T379',
    live: true,
    summary: 'Read-only secret inventory: backends, key names and presence.',
    bullets: [
      'Registered backends: vlt:, keepass: and secrets:.',
      'Key names only; values stay masked.',
      'Presence check without reading secrets.',
    ],
  },
  skill: {
    taskId: 'T380',
    live: true,
    summary: 'Rendered docs/SKILL.md, install targets and drift status.',
    bullets: [
      'Current skill version, size and content hash.',
      'Install targets: agents, claude, codex, opencode.',
      'Drift test status against the bundled CLI copy.',
    ],
  },
  mcp: {
    taskId: 'T381',
    live: true,
    summary: 'MCP transports, exposed tools/resources/prompts and a client snippet.',
    bullets: [
      'stdio transport and JSON-RPC methods.',
      'Exposed tools, resources and prompts.',
      'Copyable client configuration snippet.',
    ],
  },
}
