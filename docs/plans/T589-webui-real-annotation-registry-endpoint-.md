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
Estimated: 45m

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
<!-- provenance: row=2da5aa393040 -->
