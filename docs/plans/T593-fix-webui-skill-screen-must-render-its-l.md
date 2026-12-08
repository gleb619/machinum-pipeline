# T593 — fix(webui): Skill screen must render its labeled source and keep install targets when unavailable

## Keywords

Keywords: packages/webui/server/utils/skill-catalogue.ts, skillSurfaceFrom, diffSkill, SkillView.vue, SidebarSkillPanel.vue, skill drift, bundled copy, install targets, available false

## Goal

`skillSurfaceFrom()` prefers the bundled copy (`packages/cli/src/generated/skill-content.ts`) and
always reports `source: 'docs/SKILL.md'`. The header therefore labels stale text as the canonical
document, and `skill-copy` copies that stale text.

When both copies are missing, `available: false` hides the whole body, including the static
install targets that never depend on the document. Run `mt skill` to print the bundled copy is the
only advice, and the user cannot copy an install command.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Add `sourceKind: 'doc' | 'bundled'` to `SkillSurface`; keep `source` as the path and set it to the file actually rendered.
- [ ] Prefer `docs/SKILL.md` when it exists; fall back to the bundled copy; compute `drift` from both.
- [ ] Render the status header and the install targets in every state; gate only the document body on `available`.
- [ ] Make `skill-copy` copy exactly the rendered text and name the source in the toast.
- [ ] Tests: doc-only, bundled-only, drift, both missing; assert `source` matches the rendered text.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/skill.test.ts` exits 0 with the source-kind cases.
- `pnpm --filter=@mt/components exec vitest run src/views/SkillView.test.ts src/shell/SidebarSkillPanel.test.ts` exits 0, including the unavailable state with visible install targets.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=d883f3b269c6 -->
