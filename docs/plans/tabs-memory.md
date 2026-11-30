# Studio tab memory audit (T-memory)

## Keywords

Keywords: App.vue, KeepAlive, GraphPane.vue, RunFlowPane.vue, PipelineCodeEditor.vue, tabs-memory.md, dispose, onDeactivated


Scope: `packages/components/src` (browser bundle served by `@mt/webui`). Goal: find what keeps RAM
high when many project tabs are open, land the safe reductions now, and queue the risky ones.

## Goal

Close the remaining tab-memory gaps after the first reductions: dispose Vue Flow graphs and the
shared Monaco model/worker on deactivated tabs, and verify the effect with a browser memory timeline.

## Time

Planned: 2h
Estimated: 30m

## Steps

- [ ] Add `onDeactivated`/`onActivated` disposal for `RunFlowPane`/`GraphPane` with a plain
      node/edge snapshot so re-mount is cheap.
- [ ] Decide whether the shared Monaco model URI allows model/worker disposal; if not, document
      the constraint and keep widget-only disposal.
- [ ] Capture a browser memory timeline for 10 kept editor + run tabs before/after and record the delta.

## Done when

- Kept run tabs no longer retain a Vue Flow store and the measured browser memory drops; the
  memory doc records before/after numbers.

## 1. What holds memory today

Evidence is `file:line` at the time of the audit. "Kept" = instance survives tab switch because of
`KeepAlive`; its DOM is detached from the document but the component, reactive graph and imperative
handles stay alive.

| # | Holder | Evidence | Why it costs | Rank |
|---|---|---|---|---|
| 1 | Kept-alive tab instances | `App.vue:101` `KEEP_ALIVE_MAX = 10`; editor cache `App.vue:1175-1189`; view cache `App.vue:1210-1222` | Up to 10 whole screens stay mounted at once (editor panes and view screens use separate caches, so the practical ceiling is 20 instances). | 1 |
| 2 | One Monaco editor per kept editor tab | `panes/EditorPane.vue:88-90` async `PipelineCodeEditor`; `panes/PipelineCodeEditor.vue:365-378` disposes editor/model only in `onBeforeUnmount` | Monaco keeps a full text model, view state, decorations, markers and a language worker per tab. Deactivation never releases them. | 1 |
| 3 | Vue Flow graph per run tab | `panes/GraphPane.vue:9-11` (`VueFlow`, `useVueFlow`), `:141-142` `nodes`/`edges` refs; mounted by `views/RunFlowPane.vue` and the studio split pane | A graph keeps node/edge objects, measured dimensions, internal stores and a DOM subtree. Kept run tabs retain their own graph. | 2 |
| 4 | Run detail refresh/tick timers per kept tab | `views/RunDetailView.vue:85-86` (`tick`, `refreshTimer`), `:369` refresh interval, `:409` 1 s tick, `:528` `subscribeLiveRuns` | Every kept run tab can hold a 1 s timer plus a user-selected refresh interval, even while not visible. Timers keep the whole tab's reactive graph hot. | 2 |
| 5 | Unvirtualized log `<pre>` | `views/RunDetailView.vue:144` `filteredLog`, `:148` `mergedLog`, `:993-998` `<pre>{{ mergedLog }}` | `logTail`/log files are concatenated into one string and rendered as one text node. Thousands of lines mean a large string plus layout of one huge block; filtering re-runs over the whole tail. | 3 |
| 6 | Eagerly rendered run list | `views/RunsView.vue` (pre-change `v-for="run in runs"`); `shell/Sidebar.vue` (pre-change `v-for` over `runs`/`pipelines`) | Every run is a `li` + badge + optional buttons. Hundreds of runs are typical for a long project, and the sidebar renders on every shell re-render. | 3 (fixed) |
| 7 | Eagerly rendered pipeline list | `views/PipelinesView.vue` (pre-change `v-for="pipe in pipelines"`) | Same shape, fewer rows, but still unbounded. | 4 (fixed) |
| 8 | Shared live transport | `lib/transport/live-runs.ts:50` `subscribeLiveRuns` | Good news: one transport per topic, not one per tab. Cost is the number of subscribers and their callbacks, not the connections. | — |

Order-of-magnitude estimate for a 10-tab session (editor + run tabs mixed):

- Monaco tabs: ~5-15 MB each → **50-150 MB**.
- Vue Flow run tabs: ~2-8 MB each → **20-60 MB**.
- Kept view instances + reactive state (inspect doc, checkpoint tree, trace): ~1-4 MB each.
- Log strings + one `<pre>` per run tab: **10-40 MB** for long runs.
- Sidebar/run list DOM before windowing: 400 rows × 3-4 nodes ≈ a few MB plus O(n) diff cost.

## 2. Landed in this change (safe reductions)

- `lib/list-window.ts`: pure fixed-row window helper (`{start,end,topPad,bottomPad}`), 8 unit tests.
- `shell/Sidebar.vue`: Pipelines and Runs lists are windowed at 24 px rows with 4 rows of overscan.
  Filter, sort, keyboard (Enter/Escape), count labels and every `data-testid` are unchanged. The
  fallback viewport (20 rows) keeps jsdom/first paint bounded; `onMounted`/`onUpdated` measure the
  real container and `@scroll` updates the window.
- `views/RunsView.vue` / `views/PipelinesView.vue`: eager lists capped at 50 rows with a
  `Show more` affordance (`Show N more (M hidden)`), page size 50. Same row contract and test ids.
- `content-visibility:auto` + `contain-intrinsic-size:auto 36px` on run/pipeline rows, so offscreen
  rows skip layout/paint work even while they remain in the DOM.

Effect: unbounded sidebar and view lists no longer scale DOM with project history. The dominant
tab cost (Monaco, Vue Flow, logs) is untouched by design — it needs the wave-2 work below.

## 3. Wave 2 — recommended, NOT implemented here

App shell (`packages/components/src/App.vue`):

1. Lower `KEEP_ALIVE_MAX` (10 → 4-6) and/or use a single shared cache instead of separate view and
   editor caches. Measure with the browser memory timeline first.
2. Dispose/recreate Monaco on `onDeactivated`: keep the dirty buffer text and cursor in the tab
   store, call `editor.dispose()` + `model.dispose()` on deactivate, recreate on `onActivated`.
   This is the largest single win but needs `PipelineCodeEditor` lifecycle work and a dirty-buffer
   flush test.
3. Pause background subscriptions: only the active tab should run the 1 s tick, refresh interval
   and live-run hydration. Resume from a snapshot when the tab is re-activated.
4. Optional: store per-tab scroll/selection so a disposed-and-recreated pane restores its state.

Run detail (`views/RunDetailView.vue`):

5. Virtualize the log view (row window on `filteredLog`/`logFileContents`) instead of one
   `<pre>{{ mergedLog }}</pre>`. Reuse `lib/list-window.ts` with a fixed line height.
6. Bound `logTail` hydration and checkpoint/trace flattening; compute lazily per open section.

Flow (`panes/GraphPane.vue`, `views/RunFlowPane.vue`):

7. Drop the Vue Flow instance on `onDeactivated` when the run tab is cold, or cap kept flow tabs to
   one. Keep node/edge data in a plain snapshot so re-mount is cheap.

## 4. Guard ideas

- A components test that mounts Sidebar with 2 000 runs and asserts the rendered row count is
  bounded (already added for 400).
- A dev-only `?memdebug=1` counter of kept-alive instances and Monaco models; log once per switch.
- Do not add `watch` for this work: use lifecycle hooks, explicit setters and store events
  (the repo-wide Vue `watch` guard is a separate task).
