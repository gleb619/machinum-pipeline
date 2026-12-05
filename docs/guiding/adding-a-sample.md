# Adding a new sample

Samples = runnable mini-projects showing how to work with `mt`. Each doubles as an integration test
(pre-merge gate, see [change-workflow.md](../change-workflow.md)). Index: [samples.md](samples.md).

## Existing samples (reference)

The live, up-to-date index of existing samples is [samples.md](samples.md) — consult it instead of
duplicating a table here. Shared sample data: `books/book1/chapter-N.en.md` and `books/book2/chapter-N.en.md` (repo root).

## Layout

```text
samples/sampleN/
├── package.json        # scripts + workspace deps
├── mt.json             # project config (skip for init-style samples)
├── vitest.config.ts    # copy from sample1-tutorial/sample2-practical
├── README.md           # what you learn, layout, run/cleanup/manual steps, how test works
├── pipelines/*.ts      # default-export definePipeline(...)
├── tests/*.test.ts     # integration tests (required)
├── jsonl/.gitkeep      # runtime dirs kept via .gitkeep; outputs gitignored/cleaned
└── (optional) prepare-input.ts, simulation*.ts, run-example.ts
```

## Steps

1. **Pick name + goal.** Next free `sampleN`. One concept per sample (one new URI scheme, DSL op, or tool group).
2. **Work in a worktree/branch**, never `main` ([change-workflow.md](../change-workflow.md)).
3. **`package.json`** — copy `sample2-practical`'s. Keep `"type": "module"`, `engines.node >=22`. Deps use
   `workspace:*` (`@mt/core`, `@mt/cli`, `@mt/waypoint`, plus `@mt/tools` if used); dev deps `tsx`, `vitest`.
   Scripts:
   - `runner` — `NODE_OPTIONS='--import tsx' mt run ./pipelines/<file>.ts`
   - `example` — one-command demo (prepare input + run)
   - `cleanup` — `rm -rf` every generated output + `.mt`
   - `test` — `vitest run` (no watch script: vitest never runs in watch mode here)
4. **`mt.json`** — `{ "project": { "name": "sampleN" }, "defaults": { retry, onError, concurrency } }` (copy `sample1-tutorial`).
5. **`vitest.config.ts`** — `include: ['tests/**/*.test.ts']`, `fileParallelism: false`, `watch: false`,
   `bail: 1`, timeouts 15–20s.
6. **Pipeline** in `pipelines/`: string URIs preferred, `import '@mt/waypoint'` for side-effect scheme registration.

   ```ts
   import { definePipeline } from '@mt/core'
   import '@mt/waypoint'

   export default definePipeline()
     .from('jsonl://./jsonl/input.jsonl')
     .to('md://./chapters/en')
   ```

   Extra pipelines → named exports; run with `mt run <file> --pipeline <name>`.
7. **Input data** — reuse `books/book1` / `books/book2`, either directly through `chapter://../../books/book2` (as `sample2-practical` does) or via a `prepare-input.ts` fixture writer (`sample1-tutorial`) / HTTP client script (`simulate-book1.ts`). See [Waypoint paths](#waypoint-paths) before a copied sample.
   Never commit generated output; commit `.gitkeep` for runtime dirs.
8. **Integration test** (pattern identical across samples):
   - `SAMPLE_DIR = resolve(import.meta.dirname, '..')`, `MT_BIN = <SAMPLE_DIR>/node_modules/@mt/cli/dist/index.js`
   - `beforeAll`: `cleanup()` + write small fixed input
   - test: `execFileSync(process.execPath, [MT_BIN, 'run', './pipelines/x.ts'], { cwd: SAMPLE_DIR, env: { ...process.env, NODE_OPTIONS: '--import tsx' }, timeout })` — running the entry point through `node` keeps the test independent of the file mode, which a turbo cache replay restores as `644`
   - assert on output files (content, order, count)
   - `afterAll`: cleanup only if no test failed (keeps artifacts for debugging)
   - Test must be deterministic: no network, no LLM. Stub tools (`defineTool` in-proc) instead.
9. **README.md** — mirror existing: *What you will learn*, *Directory layout*, *How to run*
   (`npm run example`), *How to clean up*, *How to run manually*, *How the test works*.
10. **Register** — add a row to [samples.md](samples.md). Workspace glob `samples/*` already picks it up;
    run `pnpm install` to link.

## Waypoint paths

Relative `md://` and `chapter://` paths resolve against the project root. The project root is the
directory where `mt run` starts, which holds `mt.json`. These paths never resolve against the
pipeline file's directory. `resolveWaypointPath` in `packages/waypoint/src/settings.ts` applies
this rule.

Start `mt run` inside the sample directory. A run started from another directory uses that
directory as the project root, and relative paths move with it.

A sample can reach outside the repository. `sample2-practical` reads `books/book2` through its
`@book2` alias, `chapter://../../books/book2`. The path goes two levels up from
`samples/sample2-practical/`. This resolves only while the sample stays in this repository. Copy
the sample elsewhere and the source fails with `ENOENT`.

Use one of these fixes for a copied sample:

- Copy `books/book2` into the sample and read it with a path inside the project root.
- Use an absolute path.
- Generate the input with a `prepare-input.ts` fixture writer, as `sample1-tutorial` does.

## Verify (gate)

```bash
pnpm install
pnpm -C samples/sampleN run test    # new sample IT
pnpm lint && pnpm typecheck
pnpm test                           # all samples still green
```

## Rules

- Samples compose package tools: no bespoke `defineTool` in sample pipelines except tiny glue (prefer the DSL: `.flatMap`, `.tap`, `.batch`, `mt.json`); reusable tools go to the packages (`@mt/tools`) with tests and docs.
- Package ownership: reusable Tool implementations belong in `@mt/tools`; Source/Target/URI schemes belong in
  `@mt/waypoint`. Do not add a package or a sample `lib/` for shared pipeline glue; promote it to the owning
  package with tests and docs. Enforced by `pnpm lint:ownership`.
- Public API changes (new DSL op, tool, URI scheme, package boundary) need a design in `docs/plans/` and explicit
  user approval before implementation.
- Sample = teaching material: small, readable, one idea, comments only where the DSL isn't obvious.
- No secrets / API keys; no external services in tests.
- Output dirs must be wiped by `cleanup` script and test `cleanup()`.
- Don't import from `packages/*/src` — only package names (`@mt/*`).
