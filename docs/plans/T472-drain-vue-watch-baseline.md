# T472 — chore(lint): drain vue-watch baseline and flip gate to strict

## Keywords


Keywords: vue-watch-baseline.json, lint-no-vue-watch, --update-baseline, strict mode, pnpm lint

## Goal

After T467–T471 land, run `scripts/lint-no-vue-watch.ts --update-baseline` down to the allowlisted
pragma sites (ideally zero baseline entries), delete the ratchet file, and keep the gate strict in
`pnpm lint`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: 5m

## Steps

- [x] Every remaining site carries a `// vue-watch-allow:` reason (4 added: App.vue project
      switch, FileCodeViewer value/language + theme, FileView path reload).
- [x] Deleted `scripts/vue-watch-baseline.json`; the script is strict by default (no baseline,
      no `--update-baseline`/`--force`); unused/invalid pragma warnings stay.
- [x] Updated the policy doc status and `docs/steering/tech.md` with the final rule.

## Done when

- `pnpm lint:vue-watch` exits 0 on `main`; adding a `watch(` in a scratch fixture exits 1; no
  baseline entries without a pragma remain.
<!-- provenance: row=db47f3047377 -->
