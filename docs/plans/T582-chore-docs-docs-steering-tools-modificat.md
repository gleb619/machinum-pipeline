# T582 — chore(docs): docs/steering/tools/modification.md is 304 lines, the md size gate errors at 300

## Keywords

Keywords: docs/steering/tools/modification.md, docs/steering/tools/implemented.md, docs/steering/tools.md, lint-file-size.ts, lint:md, lint:size:md

## Goal

`pnpm lint:size:md` fails on `main`, and `pnpm ci:local` runs that gate. The gate errors above 300
lines, and `docs/steering/tools/modification.md` holds 304.

```text
docs/steering/tools/modification.md: 304 lines (error, limit 300)
lint:size (md): 1 error(s), 40 warning(s), limits warn>150 error>300
```

The file is one list of tool descriptions. Its last section, `### Sample-stage tools (moved from the
old samples, T129)`, runs from line 249 to the end: 56 lines about the glue the sample pipelines
use. The sibling `docs/steering/tools/implemented.md` holds 232 lines and already carries the
`## Book-stage tools (moved from sample2)` section, which covers the same package area.

The fix moves that section to the file that already holds the book-stage material. No text is
lost, and no new file appears, so no index entry has to be created.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 15m
Estimated: 3m55s

## Steps

- [ ] Fix the baseline: `pnpm exec tsx scripts/lint-file-size.ts --kind md` reports the error above,
  and `pnpm lint:md` is green apart from that gate. Name the section to move and its line range:
  `### Sample-stage tools (moved from the old samples, T129)` starts at line 249 of
  `docs/steering/tools/modification.md`.
- [ ] Move the section verbatim: cut the whole section from `docs/steering/tools/modification.md` and
  paste it into `docs/steering/tools/implemented.md` as `## Sample-stage tools (moved from the old
  samples, T129)`, placed after the `## Book-stage tools (moved from sample2)` section. Both files
  live in `docs/steering/tools/`, so the relative link `../../guiding/mock-tools.md` inside the
  section keeps resolving.
- [ ] Update the index line in `docs/steering/tools.md`: the `modification` entry drops
  `sample-stage tools`, and the `implemented` entry gains it.
- [ ] Verify: `pnpm exec tsx scripts/lint-file-size.ts --kind md` reports zero errors and
  `pnpm lint:md` is green. The moved section must read the same before and after: diff the section
  out of the old file and out of the new one and the two texts must be identical.

## Stopping number

The md size gate reports zero errors, the docs gate is green, and the moved section is
byte-identical to the section it replaces.

## Done when

- The size gate is green and `pnpm lint` reports seven of eight gates ok.
- The moved section reads the same before and after.
- The change touches only the three docs files.
<!-- provenance: row=1b69455e8ff0 -->
