# Skill screen (`api/skill`, T380)

← [webui.md](../webui.md)

`GET /api/skill` feeds the Skill screen (`components/src/views/SkillView.vue`). The response
carries the agent skill document, its SHA-256, the install targets and the drift status. The screen
never writes a file; installation stays a CLI action.

## Shape

```text
{ schemaVersion, source, available, version, text, hash, bytes, drift, installTargets }
```

- `source` — `docs/SKILL.md`, the single source of truth for the skill.
- `available` — false when neither the document nor the bundled copy can be read. The screen then
  shows the unavailable state instead of an empty document.
- `version` — the `skill-version` from the document, or the bundled copy's version.
- `text` — the skill body, rendered read-only as Markdown.
- `hash` — lowercase SHA-256 hex of `text`; `null` when unavailable.
- `bytes` — UTF-8 size of `text`.
- `drift` — `{ status: 'ok' | 'drift' | 'unknown', detail }`. `ok` means `docs/SKILL.md` and the
  copy embedded by `packages/cli/src/generated/skill-content.ts` are byte-equal, so `mt skill`
  prints the current document. `drift` names the regeneration command.
- `installTargets` — `{ name, dir, command }` per `SKILL_TARGETS`: `agents` (`.agent/skills/mt`),
  `claude` (`.claude/skills/mt`), `codex` (`.codex/skills/mt`) and `opencode`
  (`.opencode/skills/mt`). `command` is `mt skill --install --target <name>`.

## Why the backend reads files instead of importing `@mt/cli`

`tests/layers.arch.test.ts` limits `server/**` to `@mt/core`, `@mt/core/types.js`, `@mt/plugins`
and `@mt/router/standalone`. `server/utils/skill-catalogue.ts` therefore reads
`docs/SKILL.md` and `packages/cli/src/generated/skill-content.ts` from the repository, and decodes
the generated string literals without evaluating the module.

The comparison is the same one `packages/cli/tests/commands/skill.test.ts` runs. When the two
copies differ, the screen shows the red drift badge; when `pnpm test` passes, the badge is green.

The screen describes the tool, not the served project, so it does not read project files. When the
API runs from a build without either repository file, both `available` and the drift answer fall
back to the unknown state.
