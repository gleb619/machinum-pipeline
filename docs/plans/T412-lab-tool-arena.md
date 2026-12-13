# T412 — webui: Lab tool investigation screen

## Keywords

Keywords: webui, sidebar, lab, tools, structure, flow, explanation, T586

## Status

Shipped (web only; the TUI has no sidebar rail and no Lab screen). This plan replaces the earlier
tool-tryout design: Lab is a read-only investigation screen, not a tool runner.

## Goal

The Lab screen explains one registered tool in two modes:

- **Structure** (default): name, version, description, source path, `cacheable` and `idempotent`
  flags, categories, declared args (direction, target, type, default, description), and every
  declared pipeline that uses the tool.
- **Flow**: the explanation of a pipeline that uses the tool, flattened to rows. File and pipeline
  selectors choose among `usedBy`; the tool's step rows are highlighted; each step shows its type,
  name, cardinality, and retry / on-error policy when present.

Lab never invokes a tool. Standalone execution is owned by the graph drawer's
`POST /api/tools/run`; the old `mt tools call` arena idea is dropped.

## Data dependencies

| Request | Used by |
|---|---|
| `GET /api/tools` (`listTools`) | the searchable catalogue: `name`, `version`, `description`, `categories`, `usedBy`, `args`, `source`, `cacheable`, `idempotent` |
| `GET /api/pipelines/explain?declared=` (`fetchExplanation`) | Flow: the `runnable` summary (kind, id, pipeline count, step count, process mode) and the flattened steps |

The Flow list is built client-side by `findToolSteps`, `flattenExplanation` and `pipelineRows` from
`lib/explain-rows.ts`; it never imports the pipeline module in the browser.

## Navigation

- Rail entry `sidebar-lab` (`Lab`) sits between **Workers** and **Tools**.
- The sidebar panel (`sidebar-lab-panel`) is a tool search. Clicking a row emits
  `open-screen('lab', <tool>)`, so the `view:lab` tab opens-or-focuses with that tool preselected.
- `#/lab` is a valid deep link. Lab is web-only: `VIEW_NAMES` omits `lab` from the Settings panel
  picker.
- View modes are a two-tab `role="tablist"`: Structure (default) and Flow.

## Dependency: T586

The catalogue is only as complete as `GET /api/tools`. T586 fixes `toolsOf()` (which scans only
top-level `pipeline.steps`) and `exportedPipelines()` (which skips `ProcessBuilder` exports) so
nested subflow, split and batch children, fork branches and process children are included.

When T586 lands, Lab lists those tools with no UI change: the response shape stays the same. Until
then, a tool that appears only inside a nested pipeline is absent from the Lab list and from every
`usedBy`.

## Time

Planned: 2h
Estimated: -

## Steps

- [x] Sidebar rail: `sidebar-lab` entry before Tools, plus the tool-search panel.
- [x] `view:lab` screen with catalogue search and the Structure panel (flags, categories, args,
      used-by).
- [x] Flow mode: explanation fetch, file/pipeline selectors, step rows and tool-step highlight.
- [x] Route/view name `lab` in the shell and the deep link `#/lab`.
- [ ] List nested and process tools once T586 lands (no UI change; verify the catalogue count).

## Done when

- `#/lab` renders the tool search, Structure and Flow modes; the sidebar rail shows Lab before Tools.
- `LabView.test.ts` and `Sidebar.registry.test.ts` pass.
