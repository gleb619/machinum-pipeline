# T378 — webui: real Filters registry screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up, packages/webui/src, packages/components/src

## Goal

Replace the Filters stub (T378) with the `filter://` catalogue: names, parameters and examples from `@mt/filters`.

## Time

Planned: 45m
Estimated: 12m43s

## Steps

- [ ] Add `GET /api/filters` backed by the configured-filter catalogue.
- [ ] Render name, description, parameter table and a copyable example.
- [ ] Add the same filter header/footer pattern as `PipelinesView`.

## Done when

- All built-in filters are listed with parameters and at least one example each.
<!-- provenance: row=028d6824ce8f -->
