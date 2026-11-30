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

- [x] Add `onDeactivated`/`onActivated` disposal for `RunFlowPane`/`GraphPane` with a plain
      node/edge snapshot so re-mount is cheap. Landed as a separate `GraphCanvas` child (see §2).
- [x] Decide whether the shared Monaco model URI allows model/worker disposal; if not, document
      the constraint and keep widget-only disposal. Model and worker stay page-shared (§2).
- [x] Capture a browser memory timeline for 10 kept editor + run tabs before/after and record the delta (§3).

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
| 2 | One Monaco widget per kept editor tab | `panes/PipelineCodeEditor.vue:onDeactivated` disposes the widget; model is `MT_EDITOR_MODEL_URI`-shared | Monaco keeps view state, decorations, markers and layout observers per widget; the text model and TS worker are page-shared. Widget disposal landed before T473. | 1 (widget fixed; model/worker shared) |
| 3 | Vue Flow graph per run tab | `panes/GraphPane.vue` + `panes/GraphCanvas.vue`; mounted by `views/RunFlowPane.vue` and the studio split pane | A graph keeps node/edge objects, measured dimensions, internal stores and a DOM subtree. Kept run tabs retained their own graph. | 2 (fixed in T473) |
| 4 | Run detail refresh/tick timers per kept tab | `views/RunDetailView.vue` `stopBackground`/`startBackground` + `onDeactivated` | Every kept run tab could hold a 1 s timer plus a refresh interval while hidden. | 2 (fixed via `memory.pauseBackground`, default on) |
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

## 2. Landed in this change

Wave 1 (lists):

- `lib/list-window.ts`: pure fixed-row window helper (`{start,end,topPad,bottomPad}`), 8 unit tests.
- `shell/Sidebar.vue`: Pipelines and Runs lists are windowed at 24 px rows with 4 rows of overscan.
  Filter, sort, keyboard (Enter/Escape), count labels and every `data-testid` are unchanged. The
  fallback viewport (20 rows) keeps jsdom/first paint bounded; `onMounted`/`onUpdated` measure the
  real container and `@scroll` updates the window.
- `views/RunsView.vue` / `views/PipelinesView.vue`: eager lists capped at 50 rows with a
  `Show more` affordance (`Show N more (M hidden)`), page size 50. Same row contract and test ids.
- `content-visibility:auto` + `contain-intrinsic-size:auto 36px` on run/pipeline rows, so offscreen
  rows skip layout/paint work even while they remain in the DOM.

Wave 2 (T473):

- `panes/GraphCanvas.vue`: the Vue Flow host is now a child of `GraphPane`. `GraphPane` keeps the
  plain `nodes`/`edges` arrays, the fetched `graph`, the selector and the dagre position cache;
  the child owns `useVueFlow()` plus the Vue Flow DOM.
- `GraphPane` `onDeactivated` unmounts the canvas (`v-if="canvasMounted"`), which disposes the
  child effect scope: the flow store, node/edge proxies, measurement/minimap state and DOM go
  away. `onActivated` remounts it and `nodes-initialized` re-fits the view. There is no refetch
  and no re-layout — the plain snapshot is the remount source.
- `RunFlowPane` needs no separate hook: it is the thin wrapper under the kept-alive
  `RunDetailView`, so the hook fires for run tabs. The Studio split-pane `GraphPane` is not under
  `KeepAlive`; there the canvas stays mounted for the pane's lifetime.
- Test: `panes/GraphPane.run-overlay.test.ts` mounts the pane in a `KeepAlive` host and asserts that the
  canvas disappears on deactivate, reappears on activate, and the graph fetch count stays at one.

### Monaco model and worker: why they stay

`MT_EDITOR_MODEL_URI` is one page-wide URI (`file:///pipelines/current.ts`): every kept editor pane
shares the same `ITextModel`. Disposing it from one pane would blank every other kept pane and
destroy the dirty buffer that lives only in that model. Monaco also keeps one TypeScript worker per
language for the whole page and exposes no terminate/restart API, so the worker cannot be released
per tab either.

Per-tab Monaco cost is the *widget* (DOM, view state, decorations, layout observers). That widget is
already disposed in `PipelineCodeEditor` `onDeactivated` and recreated on activate from the surviving
model + saved view state. The model and worker are a fixed page floor, not a per-tab multiplier.
A per-tab model/worker would need a model URI per tab plus a dirty-buffer flush protocol — a larger
design, outside this change.

## 3. Browser memory timeline

Harness: production `pnpm --filter=@mt/components build` bundle served by a scratch mock API (no
repo files), headless Chrome `/usr/bin/google-chrome` driven by Playwright. Workspace seeded with
5 pipeline + 5 run tabs and `memory.keepAliveTabs = 10`; every tab activated once (Monaco + Vue
Flow mounted), then `view:pipelines` activated so all 10 doc tabs were deactivated/cached. Mock
graphs: 300 nodes per run tab (5 run graphs). Each sample: two CDP
`HeapProfiler.collectGarbage` calls, then `Runtime.getHeapUsage` + `Memory.getDOMCounters`.

| Sample | Before (used heap) | After (used heap) |
|---|---:|---:|
| boot, 1 view tab | 4.3 MB | 4.2 MB |
| 2/10 activated | 55.2 MB | 55.2 MB |
| 5/10 activated | 99.7 MB | 99.6 MB |
| 10/10 activated (last = run) | 199.0 MB | 170.5 MB |
| all 10 deactivated | **199.0 MB** | **163.4 MB** |

- Final delta: **−35.6 MB used heap (−18 %)**, total heap 203.8 → 167.1 MB.
- At 10/10 the after run is already 28.5 MB lower: four run canvases were disposed as their tabs
  were left. The fifth costs 7.1 MB (170.5 → 163.4 MB) on deactivate.
- CDP event listeners: 77,081 → 75,476. `Memory.getDOMCounters.nodes` did not fall in either run
  (Blink keeps detached nodes until its own GC), so heap + listeners are the signal. The live
  `.vue-flow` count after deactivation is 0 in both builds because `KeepAlive` detaches cached DOM
  either way; the difference is the retained JS graph, not the visible tree.
- Caveat: one machine and a mock graph. Absolute MB scales with graph size; the direction was
  reproducible (the after build re-run agreed within 40 KB), and the baseline heap did not drop at
  all when the 10 tabs were deactivated.

## 4. Remaining recommendations (not in this change)

1. Lower `KEEP_ALIVE_MAX` (5 → 3-4) and/or use one shared cache instead of separate view and editor
   caches, now that per-tab flow cost is gone.
2. Virtualize the run log view (`views/RunDetailView.vue`): row-window `filteredLog`/log file contents
   instead of one `<pre>{{ mergedLog }}</pre>`, reusing `lib/list-window.ts`.
3. Bound `logTail` hydration and checkpoint/trace flattening; compute lazily per open section.
4. Optional: per-tab Monaco models if the shared-model dirty-buffer constraint ever becomes a
   product problem (needs the flush protocol above).

## 5. Guard ideas

- The KeepAlive lifecycle test added in `GraphPane.run-overlay.test.ts`; extend it with a store-count assertion
  if Vue Flow ever exposes one.
- A dev-only `?memdebug=1` counter of kept-alive instances, live flow canvases and Monaco widgets;
  log once per switch.
- Do not add `watch` for this work: use lifecycle hooks, explicit setters and store events
  (the repo-wide Vue `watch` guard is a separate task).
