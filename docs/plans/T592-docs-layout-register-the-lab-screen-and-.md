# T592 — docs(layout): register the Lab screen and refresh the stale T412 plan

## Keywords

Keywords: docs/steering/layout/contract.md, docs/steering/layout/studio.md, docs/plans/T412-lab-tool-arena.md, Lab screen, web-only

## Goal

The layout contract says no extra top-level screen may exist without a contract row, but Lab is
absent from both the screen table and the studio rail order. `T412-lab-tool-arena.md` still
describes the old stub/arena instead of the current Structure/Flow investigation screen.

Update the docs so a future agent does not rebuild or remove Lab by accident.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Add Lab to the layout contract screen table or mark it explicitly web-only with the same rule.
- [ ] Add Lab to the studio rail order and note its position before Tools.
- [ ] Rewrite T412 from stub/arena to Structure/Flow investigation, including `GET /api/tools` and explanation dependencies.
- [ ] Note the tool-catalogue recursion change after T586 lands.
- [ ] Run `pnpm lint:md` and `pnpm lint:size:md`.

## Done when

- No layout doc calls Lab a stub or omits it from the screen inventory.
- `pnpm lint:md` exits 0 with 0 issues and Mermaid blocks render.
<!-- provenance: row=83258a2bc46c -->
