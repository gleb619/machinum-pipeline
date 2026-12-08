# T609 — fix(tools): annotation catalogue must include every declared TL id

## Keywords

Keywords: packages/cli/src/commands/annotations, annotation collector, defineTool, TL261, TL264, TL271, TL276, TL283, docs/steering/tools/tl-index.md, drift test

## Goal

Measured today: `pnpm annotations --kind tool` lists 100 TL ids. The sources declare 115. These 15
ids never reach the catalogue: TL002, TL011, TL016, TL062, TL071, TL261, TL264, TL271,
TL276, TL277, TL278, TL279, TL283, TL284, TL286.

The collector walks registered tool definitions, so an annotation that lives on a tool factory
that the collector never instantiates is invisible. `docs/steering/tools/tl-index.md` also carries
hand-written counts (26/21) that disagree with the table.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Classify each missing id: factory-declared tool, alias of a listed tool, removed tool, or non-tool marker.
- [ ] Collect factory metadata without invoking the tool: instantiate the factory with a metadata-only path, or attach the annotation to the exported factory.
- [ ] Add a drift test: every `TL###` literal under `packages/*/src` appears in `pnpm annotations --kind tool`, except an explicit allowlist with a written reason.
- [ ] Generate the counts in `tl-index.md` from the catalogue instead of prose; add the same check for WT### and FT###.
- [ ] Keep `pnpm annotations` under 5 s.

## Done when

- The source/catalogue diff is empty or contains only allowlisted ids with reasons.
- The drift test exits 0 and fails when one annotation is removed from the collector.
- `pnpm lint:md` and `pnpm annotations --kind tool` exit 0.
<!-- provenance: row=8253728992a5 -->
