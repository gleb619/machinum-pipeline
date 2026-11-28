# sample2 fixated chunks (replace the JSONL chunk plan)

Status: **Approved by user (2026-11-28)**. Scope: `@mt/waypoint`, `@mt/tools`,
`samples/sample2-practical`, docs.

## Keywords

Keywords: sample2-practical, fixated chunks, chunk separator, `---`, chapter.md, chapter://,
split=chunks, prune, createChapterPartSplitter, titlesToPasteInputs, ruTitleFromChapterDoc,
translate-outputs, partSeparator, chunks-plan, JSONL, T184

## Time

Planned: 4h
Breakdown: waypoint 1h · tools 1h30m · sample wiring 1h · docs/tests 30m

## Goal

Replace the extra JSONL chunk-plan source of truth with the project's existing fixated-chunk
convention: preparation writes `chapter<N>.md` files whose bodies are split by `---` separator
lines; translation reads those chapter docs and translates the existing parts. A rerun reuses the
same boundaries. No `chunks://body` process-local handoff, no `chapters/schema/chunks/*.jsonl`,
no path helper in the sample.

## Design

1. **Preparation** (`03-preparation.ts`):
   `bookChapterSource()` → `createChapterPartSplitter()` (fixator) → `@prepared-out`.
   The tool preserves frontmatter, reuses existing `---` boundaries, otherwise splits with
   `resolveTranslateBudget(ctx).partChars`, then joins with `joinChunks(parts)`.
2. **Waypoint**:
   - `chapter://<dir>?split=chunks` source yields one envelope per fixated part with
     `meta.chapterNum`, `meta.partIndex` (0-based), `meta.partCount`. Frontmatter `---` never
     counts as a boundary.
   - `chapter://<dir>?prune=true` target removes stale `chapter*.md` on a fresh run (not resume).
3. **Translation** (`04-translation.ts`):
   `.from('@prepared-chunks')` → `createRuTitleFromChapterDoc({ chaptersUri: '@chapters' })`
   → `tagWithGlossary({ chaptersUri: '@chapters' })` → body translator → parity linter →
   `createTranslateOutputs({ chaptersUri: '@chapters', titles: false, partSeparator: '\n\n' })`
   → `@chapters`. Translation only consumes prepared parts; it never splits.
4. **Aliases** (`mt.json`):
   `prepared`, `prepared-out` (`?prune=true`), `prepared-chunks` (`?split=chunks`).
   No `chunksPlanDir` / `chunksPlanUri`.
5. **Tool ownership**: the two sample-local translation tools move to `@mt/tools`:
   `titlesToPasteInputs` and `createRuTitleFromChapterDoc`. Tools accept `chaptersUri` aliases;
   `chaptersDir` stays for tests/back-compat.

## API surface

| Name | Kind | Package |
|---|---|---|
| `chapter://…?split=chunks` | source query | `@mt/waypoint` |
| `chapter://…?prune=true` | target query | `@mt/waypoint` |
| `createChapterPartSplitter()` | changed tool semantics (fixator) | `@mt/tools` |
| `titlesToPasteInputs` | exported tool | `@mt/tools` |
| `createRuTitleFromChapterDoc({ chaptersDir?, chaptersUri? })` | exported tool factory | `@mt/tools` |
| `createTranslateOutputs({ …, partSeparator? })` | new option | `@mt/tools` |
| `chaptersUri?: string` | new option on chapter tools | `@mt/tools` |

## Done when

- `chapters/schema/chunks/` is never created.
- `chapters/prepared/chapter<N>.md` contains `\n\n---\n\n` boundaries and a rerun keeps them.
- `pnpm --filter sample2-practical test`, `pnpm typecheck`, `pnpm lint:md` pass.
- `pnpm lint:size` only reports the pre-existing `docs/steering/webui.md` error (T485).
