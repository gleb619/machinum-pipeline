# T585 — sample2: add YAML frontmatter to normalized EN chapters

## Keywords

Keywords: packages/tools/src/normalization/chapter-split.ts, writeSplitOutputs, sample2-practical, frontmatter, ChapterDoc

## Goal

The webui file viewer now renders chapter frontmatter, but `chapters/normalized/*.md` are plain H1
files. Add YAML frontmatter with `number`, `title`, and `language: en` to the normalized chapter
output so the viewer exposes chapter metadata and can pair EN/RU documents without path guessing.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add a failing test in `packages/tools/src/normalization/chapter-split.test.ts` that asserts `planSplit` / `writeSplitOutputs` emits a leading `---` block with `number` and `title`.
- [ ] Serialize the frontmatter through the existing `chapter-doc-frontmatter` helpers instead of hand-written YAML.
- [ ] Update the sample2 checked-in `chapters/normalized/*.md` artifacts only after the test passes.
- [ ] Update `docs/steering/tools.md` or the sample README with the new output shape.
- [ ] Run `scripts/heavy-run.sh pnpm --filter=@mt/tools exec vitest run src/normalization/chapter-split.test.ts`.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/tools exec vitest run src/normalization/chapter-split.test.ts` exits 0.
- `pnpm -C samples/sample2-practical run test` exits 0.
- `pnpm lint && pnpm typecheck` exit 0.
<!-- provenance: row=349b719ddc11 -->
