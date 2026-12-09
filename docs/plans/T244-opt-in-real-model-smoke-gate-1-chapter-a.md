# T244 — Opt-in real-model smoke gate (1 chapter) against mock-only blind spots

## Keywords

Keywords: samples/sample2-practical/check-llm.ts, samples/sample2-practical/tests, llm-probe.ts, translate-chapters.test.ts, MT_OLLAMA_URL, smoke gate

## Goal

Both real-model bugs (bullet summary, positional block mapping) were invisible to mock tests.

Concretely: sample2-practical already has `check-llm.ts` (probes summary/ner/preprocess/translate stages
against the configured real backend) but nothing turns that into a repeatable gate: mock tests stay green
while real-model output silently breaks. Deliver an opt-in smoke gate that runs the four stages on ONE real
chapter and asserts structural invariants (non-empty summary, blocks map positionally 1:1, translated lines
non-blank, RU text present) — skipped by default in `pnpm test` (no network, no GPU), enabled by an env flag
(`MT_SMOKE_REAL=1`) with backend/model from the existing `MT_LLM_TOOL`/`MT_LLM_MODEL`/vault config. Reuse
`probeLlmConfig`/`probeCandidate` from `@mt/tools` (`llm-probe.ts`) instead of new request code.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add the smoke gate as an opt-in vitest IT (e.g. `samples/sample2-practical/tests/real-model-smoke.test.ts`)
      gated on `process.env.MT_SMOKE_REAL === '1'` (`it.skip` otherwise so the default suite never hits the
      network), pinned to one chapter from `chapters/`.
- [ ] Drive the four stages (summary, ner, preprocess, translate) on that chapter via the existing probe
      primitives from `@mt/tools`, asserting structural invariants: non-empty summary without bullet-list
      drift, positional 1:1 block mapping, non-blank translated lines.
- [ ] Add a `sample2` package script (`test:real` or `smoke:real`) that exports `MT_SMOKE_REAL=1` and runs
      the gate, documented in `samples/sample2-practical/README.md`.
- [ ] Default-suite safety: run `pnpm vitest:heavy samples/sample2-practical/tests/` without the flag and
      confirm the smoke IT skips (no network attempts), and with a mock backend (`MT_LLM_TOOL=mock`) the
      gate either skips or passes offline.

## Done when

- `pnpm vitest:heavy samples/sample2-practical/tests/` (no flag) exits 0 with the smoke IT reported skipped.
- With `MT_SMOKE_REAL=1` + a reachable backend (`.ollama-remote.md` env), the gate runs one chapter and
  asserts the invariants; result recorded (pass, or a real finding filed as its own task).
- `pnpm exec biome ci samples/sample2-practical && pnpm typecheck` exits 0.

<!-- provenance: row=db73121d3e6b layout=347ba342e2da -->
