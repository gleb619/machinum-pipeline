# T377 — webui: real Waypoints registry screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up

## Goal

Replace the Waypoints stub (T377) with the URI-scheme registry: scheme, lifestyle, source/target capability and usage notes.

## Time

Planned: 45m
Estimated: 12m43s

## Steps

- [ ] Expose `@mt/waypoint` factories from a new `GET /api/waypoints` route (annotations or a static registry).
- [ ] Render scheme cards with lifecycle, capabilities and an example URI.
- [ ] Add filter and detail panes consistent with the Tools registry.

## Done when

- Every registered scheme appears once with lifestyle/capability, and the filter narrows the list.
<!-- provenance: row=a2c397e9091f -->
