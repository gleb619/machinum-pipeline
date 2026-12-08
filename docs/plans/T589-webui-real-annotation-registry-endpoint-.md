# T589 — webui: real annotation registry endpoint and truthful Annotations panel (T404)

## Keywords

Keywords: api/annotations, T404, AnnotationRegistryView.vue, registry-panels.ts, annotations manifest, useCase, tool, waypoint, filter

## Goal

There is no `/api/annotations` route. The sidebar currently combines all tools, all waypoints and
all filters; it omits use cases and does not show only annotated objects. The full Annotations
screen is still a stub. The sidebar therefore claims a feature the product does not have.

Implement T404 as one generated registry surface shared by the full screen and the sidebar.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 3h
Estimated: 3h

## Steps

- [ ] Write the design for a generated annotation manifest and `GET /api/annotations`; get explicit API approval.
- [ ] Generate rows for tool, waypoint, useCase, category and filter annotations with stable ids and refs.
- [ ] Add the route with `{ available, generatedAt, rows, warnings }` and a drift/missing-manifest state.
- [ ] Rewrite `AnnotationRegistryView.vue` with kind chips, search over id/name/category/ref, grouped results and an empty state.
- [ ] Rewrite the sidebar Annotations panel to show kind counts and a short preview, then open the full screen.
- [ ] Remove the fake combined tools/waypoints/filters list.
- [ ] Tests: manifest present/missing/malformed, search by TL/WT/UC/FT/tag, kind grouping, sidebar counts.

## Done when

- Sidebar and full Annotations screen show the same registry and counts.
- `pnpm --filter=@mt/webui exec vitest run tests/api/annotations.test.ts` exits 0.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/views/AnnotationRegistryView.test.ts src/shell/Sidebar.registry.test.ts` exits 0.
- `pnpm lint && pnpm typecheck` exit 0.
## Design

### Generated manifest

The annotation registry is process-wide runtime metadata (`listAnnotations()`); the webui backend
may import only `@mt/core`, and the serving process never imports `@mt/tools` or `@mt/waypoint`.
The registry is therefore generated once from the built packages and checked in:

- `scripts/annotations.ts --manifest <path>` writes `{ schemaVersion, generatedAt, source, rows }`
  using the same collectors as `pnpm annotations` (core, waypoint, tools, filters and every
  built CLI command module, which registers the `useCase` rows).
- `pnpm annotations:manifest` regenerates `packages/webui/server/utils/annotation-manifest.json`.
- A drift test compares the manifest rows with the live registry whenever the package `dist`
  directories exist, so a stale manifest fails CI instead of silently lying.

Each row has a stable key and keeps the searchable fields:

```ts
interface AnnotationRegistryRow {
  id: string          // `<kind>:<annotationId|categories>:<target>` — stable across runs
  kind: 'tool' | 'waypoint' | 'useCase' | 'category' | 'filter'
  annotationId: string // TL### / WT### / UC### / FT###; '' for a category row
  categories: string[]
  name: string
  description: string | null
  refs: string[]
  target: string      // annotated value name (tool, command function, scheme factory)
}
```

### `GET /api/annotations`

Project-independent, like `GET /api/waypoints`. The route reads the manifest from
`server/utils/annotation-manifest.json` relative to the route module and answers:

```ts
{ schemaVersion: 1, available: boolean, generatedAt: string | null, rows: AnnotationRegistryRow[], warnings: string[] }
```

- missing file, unreadable JSON, wrong `schemaVersion` or a non-array `rows` → `available: false`,
  `rows: []`, one warning naming the cause. The UI says the manifest is missing instead of
  rendering a half-true list.
- `packages/webui/package.json` copies the manifest into `dist/utils/` at build time so the built
  server reads the same file as the source server.

### One surface, two views

`packages/components/src/lib/api.ts` exposes `listAnnotations()`. The full screen and the sidebar
panel both call it, so counts and rows cannot drift:

- `AnnotationRegistryView.vue`: kind chips with counts, one search field over
  id/name/category/ref/target, results grouped by kind, `generatedAt` line, unavailable and empty
  states.
- `SidebarRegistryPanel.vue` Annotations branch: kind counts plus a short preview of the first
  rows; "Open Annotations" opens the full screen. The combined tools/waypoints/filters list is
  deleted.

