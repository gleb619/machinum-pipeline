# T603 — fix(webui): reject non-POST mutations on install, search rebuild, and run items

## Keywords

Keywords: packages/webui/server/routes/api/install.ts, search/rebuild.ts, runs/[id]/items.ts, defineEventHandler, getMethod, 405, docs/steering/webui.md

## Goal

Nitro file routes are method-agnostic: every `defineEventHandler` in these files answers any
HTTP method. As a result:

- `GET /api/install` runs the `scripts.install` pipeline (`install.ts:24`);
- `GET /api/search/rebuild` starts an index run (`search/rebuild.ts:19`);
- `GET`, `PUT` and `DELETE /api/runs/:id/items` try to append an envelope (`items.ts:52`).

A browser prefetch, a link preview or a crawler can start writes. The docs also promise
`GET /api/runs/:id/items` as a paginated list (`docs/steering/webui.md:61`); the handler never
lists anything.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Guard each mutating handler with `getMethod(event) !== 'POST'` and return 405 with an `Allow: POST` header; optionally split `items.post.ts`.
- [ ] Implement `GET /api/runs/:id/items` as a bounded, paginated envelope list, or delete the doc line and the promise; prefer implementing it because the Run detail drawer reads it.
- [ ] Add a method-matrix test per route: GET/PUT/DELETE return 405 and never call the runner, the rebuild starter or the store writer.
- [ ] Add a test that `POST` behaviour is unchanged (install 409, rebuild runId, items append).
- [ ] Update `docs/steering/webui.md` and the admin API docs.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api` exits 0 with the method matrix.
- `curl -X GET /api/install` on a served project returns 405 and does not create a run.
- `pnpm --filter=@mt/webui run typecheck` and `pnpm lint` exit 0.
<!-- provenance: row=23fb05f42865 -->
