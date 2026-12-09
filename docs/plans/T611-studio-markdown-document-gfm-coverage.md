# T611 — feat(studio): render GFM tables, links, blockquotes, and rules in MarkdownDocument

## Keywords

Keywords: packages/components/src/panes/MarkdownLog.vue, packages/components/src/views/MarkdownDocument.vue, markdown, GFM, book.md

## Goal

`MarkdownDocument` reuses the run-log subset: headings, paragraphs, lists, code, bold and inline
code. Sample2 `book.md` links and report tables render as plain paragraphs. Add GFM tables, links,
blockquotes and horizontal rules without `v-html`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add failing `MarkdownLog` tests for a GFM pipe table, a `[label](target)` link, a `>` blockquote and a `---` rule.
- [ ] Extend the block parser with `table`, `blockquote` and `rule` blocks; keep the existing inline parser.
- [ ] Render tables with `<table>`, `<thead>`, `<tbody>` and escaped cell text; render links with `<a>` only for `http:`, `https:`, `#` and relative targets.
- [ ] Render blockquotes with a left border and `<hr>` for rules; never use `v-html`.
- [ ] Verify `samples/sample2-practical/chapters/book/book.md` renders its TOC as links and its frontmatter stays in `file-yaml-header`.
- [ ] Add the supported subset to `docs/steering/layout/studio.md` section 10.4b.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/panes/MarkdownLog.test.ts src/views/MarkdownDocument.test.ts src/views/FileView.test.ts` exits 0.
- A manual render of `book.md` shows the TOC as links and no raw `|` table rows.
- `pnpm lint && pnpm typecheck` exit 0.

<!-- provenance: row=29ba76a4eedc -->
