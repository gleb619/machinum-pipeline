# T376 — webui: real Tools registry screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up

## Goal

Replace the Tools sidebar stub (T376) with a registry built from the tool catalogue: search, categories, per-tool description, source package and required config.

## Time

Planned: 45m
Estimated: 17m12s

## Steps

- [ ] Add `GET /api/tools` returning `pnpm tools --json`-equivalent metadata (name, category, description, package).
- [ ] Render a registry list in `views/RegistryStubView.vue` replacement or a new `ToolsView.vue` with a filter header and a detail pane.
- [ ] Cover the empty/error/loading states and link a tool to an example pipeline from the samples.

## Done when

- Registry lists every tool from `pnpm tools`, filtering works, and a tool detail shows its description and category.
<!-- provenance: row=a37edf516a92 -->
