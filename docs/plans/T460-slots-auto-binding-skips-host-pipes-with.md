# T460 — slots: auto-binding skips host pipes whose root step is a subflow

## Keywords

Keywords: packages/core/src/slots.ts, packages/core/src/slot-binding.ts, canBindTemplate, applyTemplate, applySlotBinding, hostEndpointSlotMatches, fillHole, templateTail, subflow, config.pipeline, packages/core/tests/slot-binding.test.ts, docs/steering/core/slots.md

## Goal

Auto-binding (`applySlotBinding`) wraps only a host's root `.to()`. `canBindTemplate` returns
`false` when the template declares a target hole and the host has no root target. The host then
stays plain.

Many real hosts have no root target. They read a source and end in a subflow; the subflow child
owns the target. sample2 `summary`, `ner`, `vocabulary`, `glossary`, `glossaryIndex` and
`translateTitles` all have this shape:

```ts
const summaryChild = definePipeline({ id: 'practical-summary-child' })
  .use(summaryWriter)
  .to('@chapters')

export const summary = definePipeline({ id: 'practical-summary' })
  .from('@normalized')
  .subflow('batch://', summaryChild)
```

With the `git` slot template enabled, these pipes never commit, because the root has no `.to()`.

**New rule (subflow-target mode).** All three conditions must hold:

1. The template declares a target hole.
2. The host has no root target step.
3. The last root step of the host is a `subflow` step whose `config.pipeline` is a child
   `Pipeline`.

Then the binding wraps the **subflow child's target** instead of a root target:

- Root steps stay as they are, except that the terminal subflow step gets the bound child.
- The bound child gets: its own steps before its target, then the template tail steps, then its
  target with the hole filled (`fillHole` with the child's target URI).
- The bound child gets the template interceptors first, then its own.
- The template's source hole is **not** applied. The root source stays the host's own source.
  The in-place `git://?inner=<endpoint>&commit=on-close` target needs no git source.
- The child's `id`, `retry`, `onError` and `envDefaults` win, as for a root host.

A host in subflow-target mode whose child has no target for the declared slot stays plain (the
same object). A host with no root target whose last root step is not a subflow stays plain. A host
with a root target binds exactly as before. A template with only a source hole binds at the root
exactly as before. Multiple templates still apply outermost-first.

The step type is `'subflow'` and the child is at `step.config.pipeline`
(`packages/core/src/dsl/builder.ts`, `subflow()`). A subflow given as a URI string has no child
pipeline; such a host stays plain.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 50m
Estimated: 14m8s

## Steps

- [ ] Add a `describe('applySlotBinding — subflow targets', …)` block to
  `packages/core/tests/slot-binding.test.ts`. Write these tests before the implementation:
  (a) host `.from('@normalized').subflow('batch://', child)` with a both-holes template and a child
  `.to('@chapters')`: the child's target becomes the template target URI with
  `inner=%40chapters`, the template tail sits before it, the template interceptors come first,
  and the root step count is unchanged; (b) the child's target selects another `?slot=`: the host
  is returned as the same object; (c) no root target and the last root step is a tool: the same
  object; (d) the subflow argument is a URI string: the same object; (e) a root-target host gives
  the same result as before the change.
  Check: `pnpm --filter=@mt/core exec vitest run tests/slot-binding.test.ts` fails on (a) only.
- [ ] Implement subflow-target mode in `packages/core/src/slots.ts` (`canBindTemplate`,
  `applyTemplate`) and `packages/core/src/slot-binding.ts`. Reuse `fillHole` and `templateTail`.
  Keep `slots.ts` under 600 lines (it is 414 now) and add no explanatory comments.
  Check: the test command from step 1 passes.
- [ ] Add one `loadRunnable` test: a module that exports a subflow-ending host plus an enabled
  `mt.json` binding binds the child target.
  Check: the test command from step 1 passes.
- [ ] Update `docs/steering/core/slots.md`: replace the first bullet of "v1 limits" with the
  subflow-target rule. Check `docs/SKILL.md`: change it only if it describes the root-only limit;
  if you change it, bump `skill-version` + date and run `pnpm --filter=@mt/cli gen:skill`.
  Check: `pnpm exec biome ci . && pnpm typecheck` exits 0.
- [ ] Run the core suite: `pnpm vitest:heavy packages/core`. Then `pnpm build:bin && pnpm smoke:bin`
  (core changed).
  Check: both exit 0.

## Done when

- `pnpm --filter=@mt/core exec vitest run tests/slot-binding.test.ts` prints all tests passed,
  including the five subflow-target tests.
- `pnpm --filter=@mt/core exec vitest run tests/slots.test.ts` passes unchanged.
- `pnpm exec biome ci . && pnpm typecheck` exits 0.
- `wc -l packages/core/src/slots.ts` prints fewer than 600.
- `docs/steering/core/slots.md` no longer lists the root-only limit.
<!-- provenance: row=f1b1cdf22b28 -->
