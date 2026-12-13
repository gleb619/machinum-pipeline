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

- [ ] Run `--update-baseline`; confirm counts only shrink and every remaining site has a
      `// vue-watch-allow:` reason.
- [ ] Delete `scripts/vue-watch-baseline.json` (or keep it empty) and make the script strict by
      default; stale/unused pragma warnings stay.
- [ ] Update the policy doc status and `docs/steering/tech.md` with the final rule.

## Done when

- `pnpm lint:vue-watch` exits 0 on `main`; adding a `watch(` in a scratch fixture exits 1; no
  baseline entries without a pragma remain.
<!-- provenance: row=db47f3047377 -->
