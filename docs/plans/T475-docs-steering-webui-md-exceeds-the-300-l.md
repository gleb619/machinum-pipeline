# T475 — docs(steering): webui.md exceeds the 300-line size gate

## Keywords

Keywords: docs/steering/webui.md, lint:size, markdown, docs split, 300 line gate

## Goal

`docs/steering/webui.md` is 321 lines, above the 300-line `lint:size` error gate (already red on
main). Split the route table/API notes into a sub-page under `docs/steering/webui/` or trim, then
update the relative links.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: -

## Steps

- [ ] Split or trim the file below 300 lines without losing route/API content.
- [ ] Update the links in `docs/steering/webui.md` and `docs/README.md` if a sub-page is added.

## Done when

`pnpm lint:size` reports `docs/steering/webui.md` under the error limit (warn allowed) and
`pnpm lint:md` is green.
<!-- provenance: row=df80d3030b1a -->
