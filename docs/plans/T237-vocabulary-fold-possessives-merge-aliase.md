# T237 — Vocabulary: fold possessives, merge aliases, tighten proper/rare-repeat

## Keywords

Keywords: packages/tools/src/normalization/vocabulary-report.ts, packages/tools/src/normalization/glossary-lexicon.ts, foldVocabCounts, capRatio, stat-freq, glossary-lexicon, FREQUENT_WORDS, CALENDAR_WORDS

## Goal

The statistical vocabulary stage keeps noise terms and splits the aliases of one term.

Measured on `books/book2` (21 chapters):

* `march` and `friday` are classed `proper` — a date word is capitalised by the date,
  not by the name.
* `cormac doyle's` is a term of its own, split from `cormac doyle`.
* `answer` survives as a `rare-repeat`.

Fix the three noise sources without touching the pipeline shape:

1. **Fold the possessives.** A possessive loses its ending (`doyle's` -> `doyle`), so the
   aliases of one term merge into one candidate with the summed count. The threshold and
   `df`/`chapters[]` are computed on the merged count.
2. **Drop the contractions.** `isn't` is a form of a function word, never a term of its own.
3. **Tighten the kinds.** A term that names a date (`march`, `friday`) is not a proper name;
   a frequent English word (`answer`) is not a recurring term. Both are dropped.

The counts of the chapters keep adding up to the count of the term, so the artefact
invariant of the sample IT holds by construction.

## Design

New in `packages/tools/src/normalization/vocabulary-report.ts`:

* `foldVocabCounts(report: StatFreqReport): Map<string, number>` — **public export**.
  Folded term counts of a frequency report: the aliases of one term are merged into one
  entry and the contractions are left out. The stage counts with this map, so
  `cormac doyle` and `cormac doyle's` are one term.
* `VocabularyDrops` gains `contraction`, `calendar` and `frequent` counters (diagnostics
  for the run log).

Private in the same module: `foldVocabTerm` (the fold itself), the `POSSESSIVE` / `APOSTROPHE`
patterns, and the new drop rules.

New in `packages/tools/src/normalization/glossary-lexicon.ts`:

* `CALENDAR_WORDS` — month and weekday names, lower-cased.
* `FREQUENT_WORDS` — frequent English words with the inflections derived from the base
  forms (`smile` -> `smiles`, `smiled`, `smiling`).

`FREQUENT_WORDS` is a separate set on purpose: `COMMON_WORDS` guards the name heuristics
("never a proper name on their own") and must not absorb the domain words of the corpus
(`bay`, `yard`, `row`, `hill`, `point`, `street`, `pier`, `cape`, `harbor`, `guard`,
`coast`, `marine`, `electronics`, `ward`) — the NER trims leading and trailing common
words, so `marrow bay` or `ward marine electronics` would break. `FREQUENT_WORDS` guards
the statistical vocabulary only.

`COMMON_WORDS` itself stays as it is: the NER trims a leading or trailing common word of
a candidate, so a month name (`june`, `august`) must not join it — a person named `June`
would lose the name. The calendar words are a list of their own, used by the vocabulary
only.

Drop order of a candidate: stopword edge -> phrase of top unigrams -> calendar word ->
count below the threshold -> classify -> frequent word.

## Steps

1. Extend `glossary-lexicon.ts` with `CALENDAR_WORDS` (months, weekdays) and
   `FREQUENT_WORDS` (base forms plus the derived inflections).
2. Fold the terms in `vocabulary-report.ts`: strip the possessive ending, merge the
   aliases into one candidate, drop the contractions, and count the chapters on the
   folded terms.
3. Add the noise rules: a term that names a date is not `proper`, a frequent word is not
   a `rare-repeat`; report the drops in `VocabularyDrops` and in the debug log line.
4. Cover the fold in `packages/tools/src/normalization/vocabulary-report.test.ts` (merge,
   contraction, calendar, frequent word) and in the sample IT
   `samples/sample2-practical/tests/vocabulary.test.ts` (the per-chapter invariant runs
   on the folded counters, plus the noise terms are gone).
5. Gates: `pnpm --filter=@mt/tools test`, `pnpm --filter=@mt/tools typecheck`,
   `pnpm lint`, `pnpm lint:size`, the sample2 IT.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->

Planned: 45m
Estimated: -

## Done when

- `chapters/schema/vocabulary.json` of the sample2 vocabulary pipeline holds no
  `march`, `friday`, `answer`, `doyle's` or `cormac doyle's` term.
- `cormac doyle` (9) and `doyle` (18) are one term each, and the count of the chapters
  of a term adds up to its count.
- `pnpm --filter=@mt/tools test` and the sample2 vocabulary IT are green; `pnpm lint`,
  `pnpm lint:size` and `pnpm typecheck` are green.

<!-- provenance: row=5b02f87e1901 layout=347ba342e2da -->
