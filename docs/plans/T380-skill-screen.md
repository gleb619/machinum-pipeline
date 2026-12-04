# T380 — webui: Skill screen

## Keywords

Keywords: webui, sidebar, registry, stub follow-up

## Goal

Replace the Skill stub (T380) with a rendered `docs/SKILL.md`, the install targets (`claude`, `agents`, `codex`) and drift status against `mt skill`.

## Time

Planned: 45m
Estimated: 20m35s

## Steps

- [ ] Add `GET /api/skill` returning the built skill text and a content hash.
- [ ] Render Markdown read-only and show the drift test status (`skill.test.ts`).
- [ ] Show the `mt skill --install --target <name>` commands with copy buttons.

## Done when

- The screen shows the current skill text and a green/red drift indicator matching `pnpm test`.
<!-- provenance: row=a97ea4005eb3 -->
