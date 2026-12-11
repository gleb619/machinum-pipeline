# T293 — CLI typecheck needs @mt/tools built (new optional devDependency)

## Keywords

Keywords: packages/cli/src/commands/doctor, packages/cli/src/commands/doctor/types.ts, packages/tools/src/core/llm-picker.ts, packages/tools/src/core/llm-config.ts, packages/cli/package.json, typecheck

## Goal

`@mt/tools` is an **optional** runtime dependency of the CLI. `packages/cli` lists it as a
devDependency and imports it lazily (`await import('@mt/tools')`), so the CLI must start and compile
without it. The doctor command (T606) broke that contract with a type-level import:
`type ToolsModule = typeof import('@mt/tools')` in `packages/cli/src/commands/doctor/collect.ts:27`
and `packages/cli/src/commands/doctor/probes.ts:4`. Those types resolve to `packages/tools/dist`, so a
tree without a built `@mt/tools` cannot typecheck the CLI.

Hypothesis (falsifiable): after the fix, `pnpm --filter=@mt/cli exec tsc -p . --noEmit` exits 0 in a
tree where `packages/tools/dist` does not exist, and `mt doctor` keeps its current behavior — it warns
and continues when the optional package is absent.

Scope: no public API change. The `mt doctor` command, its flags and its document shape stay the same,
so `docs/SKILL.md` does not change.

Rejected alternative: let the CLI's typecheck script build `@mt/tools` first
(`pnpm --filter=@mt/tools build && tsc --noEmit`). That keeps the compile-time check against the real
package, but it leaves the optional package a compile-time requirement and makes one package's
typecheck depend on another package's build.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 45m

## Steps

- [ ] Measure the failure. Move `packages/tools/dist` aside (`mv packages/tools/dist
      /tmp/tools-dist-backup`), run `pnpm --filter=@mt/cli exec tsc -p . --noEmit`, and record the
      output: `TS2307: Cannot find module '@mt/tools'` on `doctor/collect.ts:27` and
      `doctor/probes.ts:4`, plus the cascading `TS7006`/`TS2345` errors in `doctor/probes.ts`. Restore
      the directory afterwards.
- [ ] Declare the doctor contract in the CLI. Add the tools contract the doctor uses to
      `packages/cli/src/commands/doctor/types.ts` (the CLI's own doctor types — no import of
      `@mt/tools`): `readCandidates`, `readLlmConfig`, `probeLlmConfig`, `probeCandidate`, and the
      layer shape `{ provider, model, use? }` with the providers the CLI maps (`router`, `openrouter`,
      `ollama`). Take the member shapes from `packages/tools/src/core/llm-picker.ts` and
      `packages/tools/src/core/llm-config.ts`.
- [ ] Drop the type-level import. Replace `type ToolsModule = typeof import('@mt/tools')` in
      `doctor/collect.ts` and `doctor/probes.ts` with the local contract. Keep the runtime
      `await import('@mt/tools')` in `collect.ts` — it stays the optional lazy import.
- [ ] Add the seam. Let `collectDoctor` take the optional tools module as an argument (default: the
      lazy `import('@mt/tools')`), so the doctor's tools path runs with the optional package absent.
- [ ] Cover the path. Add `packages/cli/tests/commands/doctor.tools.test.ts`: a fake tools module
      drives `readCandidates`, `readLlmConfig` and the probes, and the document must list the
      candidates and the probe results. The existing `tests/commands/doctor.test.ts` keeps the
      "tools unavailable" path green.
- [ ] Prove the hypothesis. With `packages/tools/dist` absent again, run
      `pnpm --filter=@mt/cli exec tsc -p . --noEmit` and record that it exits 0. Restore the directory
      afterwards.
- [ ] Run the repo gates: `pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts
      tests/commands/doctor.tools.test.ts`, `pnpm typecheck`, `pnpm lint`. The `lint:size` gate fails
      only on the pre-existing files (T621).

## Done when

- `packages/tools/dist` absent -> `pnpm --filter=@mt/cli exec tsc -p . --noEmit` exits 0. Record the
  output.
- `grep -rn "typeof import('@mt/tools')" packages/cli/src` finds nothing.
- `pnpm --filter=@mt/cli exec vitest run tests/commands/doctor.test.ts tests/commands/doctor.tools.test.ts`
  exits 0.
- `pnpm typecheck` exits 0.
- `pnpm lint` exits 0 apart from the pre-existing `lint:size` errors (T621).
- `mt doctor` keeps its flags and its document shape; `docs/SKILL.md` does not change.

## Notes

The doctor's tools path has no test today, so step 5 adds the first one. The contract lives in the
CLI, so the tools package can drift from it; the new test pins the runtime shape the CLI relies on.
<!-- provenance: row=f04bbd50bc26 -->
