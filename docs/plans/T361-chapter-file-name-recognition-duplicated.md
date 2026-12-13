# T361 — Chapter file-name recognition duplicated between waypoint and core

Status: **Approved by the user on 2026-12-13** (API-change gate cleared: new public exports in `@mt/core`).

## Keywords

Keywords: AUTHORED_CHAPTER_RE, CHAPTER_FILE_RE, langOfDir, chapterFromName, packages/core/src/chapters.ts, packages/core/src/project-content.ts, packages/waypoint/src/chapter-input.ts, packages/waypoint/src/constants.ts, packages/waypoint/src/chapter-files.ts

## Goal

One implementation of chapter-file naming and chapter-language detection, hosted in `@mt/core`.

Verified duplicates:

- `packages/waypoint/src/constants.ts:25` `AUTHORED_CHAPTER_RE` is byte-identical to `packages/core/src/constants.ts:297` `CHAPTER_FILE_RE` — both are `/^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i`.
- `langOfDir` is duplicated in `packages/core/src/project-content.ts:370` and `packages/waypoint/src/chapter-input.ts:63`. Both return the deepest path segment and `undefined` for the root directory.

Name collision to keep apart: waypoint also defines its own narrower `CHAPTER_FILE_RE` (`/^chapter(\d+)\.md$/i`, `packages/waypoint/src/constants.ts:17`), used by `packages/waypoint/src/chapter-files.ts`. It is not a duplicate of the core regex and must keep its own semantics.

## Verified behavior

`packages/waypoint/src/chapter-input.ts:164` `chapterFromName` matches in two steps: first `chapterNumFromFileName` (the narrow waypoint regex, number only), then `AUTHORED_CHAPTER_RE` (number plus an optional language segment). The narrow regex is a subset of the wide one, and for `chapter1.md` both yield the same result, so a single wide match preserves the behavior: the number from group 1, the language from group 2 when present, otherwise the directory language.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 55m
Estimated: 15m32s

## Steps

- [ ] Add `chapterFileMatch(name)` to `packages/core/src/chapters.ts`. It applies the wide regex and returns `{ num: number; lang?: string }` or `undefined`. Keep the regex inside the function — do not export a constant, so the pinned public constant surface in `packages/core/src/constants-public.ts` stays unchanged.
- [ ] Add `chapterLanguageFromDir(relativeDir)` to `packages/core/src/chapters.ts`, returning the deepest path segment or `undefined` for the root directory.
- [ ] Export both functions from `packages/core/src/index.ts`.
- [ ] Re-point `packages/core/src/project-content.ts` at `chapterFileMatch` and `chapterLanguageFromDir`. Delete its local `langOfDir` and its use of the internal `CHAPTER_FILE_RE`.
- [ ] Re-point `packages/waypoint/src/chapter-input.ts` at the two core functions. Delete its local `langOfDir` and its `AUTHORED_CHAPTER_RE` import from `./constants.js`.
- [ ] Delete `AUTHORED_CHAPTER_RE` from `packages/waypoint/src/constants.ts`. Leave waypoint's own `CHAPTER_FILE_RE` untouched.
- [ ] Add `packages/core/tests/chapter-file-match.test.ts`: match `chapter7.md`, `chapter-1.en.md`, `chapter_03.md`, `chapter 4.md`, `chapters.md` and `notes.md` against `chapterFileMatch`. Assert the number and the language capture for each, and assert `chapterLanguageFromDir` returns `undefined` for `''` and the deepest segment for `en/ru'`.
- [ ] Run the gates: `pnpm exec biome ci . && pnpm typecheck && pnpm test:heavy`.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Export `AUTHORED_CHAPTER_RE` from core as a constant | The pinned public constant surface (`constants-public.ts`) would widen. A function hides the regex and returns the parsed result both callers need. |
| Move waypoint's narrow `CHAPTER_FILE_RE` to core too | It has different semantics from the wide regex. Merging them would change which file names waypoint recognizes. |
| Leave `langOfDir` in place | It is the exact duplication the row names. |

## Done when

- `pnpm --filter=@mt/core exec vitest run tests/chapter-file-match.test.ts` exits 0.
- `grep -rn "function langOfDir\|AUTHORED_CHAPTER_RE" packages/core/src packages/waypoint/src` prints nothing.
- `pnpm typecheck` exits 0.
- `pnpm test:heavy` exits 0.

## API-change gate

`@mt/core` gains public exports: `chapterFileMatch` and `chapterLanguageFromDir`. CLAUDE.md requires a design under `docs/plans/` and explicit user approval before implementation. This document is the design. The user approved the change on 2026-12-13. The approval named `AUTHORED_CHAPTER_RE` and `langOfDir`; the slice keeps that scope but exposes them as functions instead of a public constant, so the pinned public constant surface stays unchanged.
<!-- provenance: row=dcddfcb7e506 -->
