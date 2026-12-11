# Core — public API

> Part of [the core steering doc](../core.md).

## Public API (`src/index.ts`)

Re-exports everything needed by consumers:

- `definePipeline`, `pipe`, `defineTool`, `defineSource`, `defineTarget`, `defineWaypoint`, `defineProcess` (DSL builders; `defineProcess(pipelines, ...)` = process form, see [Processes](dsl.md#processes))
- `isPipeline`, `isProcess` (type guards; see [Processes](dsl.md#processes))
- `Exchange` (`Envelope` deprecated alias), `Source`, `Target`, `Tool`, `ToolArg`, `Pipeline`, `Lifecycle`, `RunState` (types)
- `GlobalContext`, `RunContext`, `ToolContext`, `SourceContext`, `TargetContext` (contexts)
- `loadGlobalContext`, `parseEnvFile`, `readMtConfig`, `readMtConfigSync`, `MtConfig`, `DEFAULT_MT_CONFIG` (mt.json → `GlobalContext`)
- `runToolCli` (`ToolCliOptions`) — expose a `Tool` as a standalone stdin/stdout JSON CLI (UC011, see [tool-cli.ts](contexts.md#tool-clits--runtoolclitool-options))
- `UriRegistry`, `registry`, `Splitter`, `registerSource`, `registerTarget`, `registerSplitter`, `resolveSource`, `resolveTarget`, `resolveSplitter`, `hasSplitter` (URI + splitter registry)
- `defineFilter`, `defineFilterAlias`, `filters`, `FilterRegistry`, `resolveFilter`, `tryResolveFilter`,
  `listFilters`, `listFilterAliases`, `parseFilterUri`, `FILTER_NAME_PATTERN`, `resetFilterRegistry`,
  and the types `Filter`, `FilterDecision`, `FilterPredicate`,
  `InlineFilterPredicate`, `FilterPrepare`, `FilterParams`, `FilterParamSpec`, `FilterAppliesTo`,
  `FilterContext`, `FilterRef`, `FilterStepConfig`, `FilterStepStats`, `ParsedFilterUri`
  (named `filter://` filters — see [filters.md](filters.md#registry-and-builders))
- `acquireListener`, `ListenerLease`, `HttpRouteHandler` (refcounted shared HTTP listener registry)
- `Runner`, `Store`, `Cache`
- Project content readers: `readBookContent`, `readChapterContent`, `readProjectText`, `resolveProjectPath`,
  `BookReadResult`, `BookChapterEntry`, `ChapterReadResult` (UC041; the resolver the MCP
  `book.read`/`chapter.read` tools and `resources/read` share)
- Metrics: `MetricsEvent`, `MetricsRunSummary`, `MetricsRecorder`, `MetricsStore`, `SqliteMetricsStore`,
  `createMetricsRecorder`, `BufferedMetricsRecorder`, `metricsEnabled`, `defaultMetricsDbPath`
- Intra-tool stages: `defineStage`, `wrap`, `StageError` + `Stage`, `StageFn`, `WrappedChain`,
  `StageInterceptor`, `StageHookEvent`, `StageResultEvent`, `StageOutcome` (see [wrap.ts](wrap.md#wrapts--intra-tool-stages-metricscheckpoints-inside-a-tool))
- Event bus: `emitEvent`, `subscribeEvent`, `BusEvent`, `BusEventListener` (see [event-bus.ts](engine.md#event-busts--process-wide-publishsubscribe))
- Pipeline inspection: `buildExplanation`, `BuildExplanationOptions`, `ExplainContext`, `createExplainContext`,
  `PipelineExplanation`, `ExplainedPipeline`, `ExplainedStep`,
  `ExplainedRunnable`, `ExplainedRuntime` (the model behind `mt explain` and the webui graph);
  `buildPipelineGraph`, `PipelineGraph`, `PipelineGraphNode`, `PipelineGraphEdge`, `PipelineGraphBranch`,
  `PipelineGraphContainer`, `PipelineNodeKind` (see
  [pipeline-graph.ts](engine.md#pipeline-graphts--ui-graph));
  `loadRunnable`, `collectPipelines`, `Runnable`, `LoadRunnableOptions`, `CollectPipelinesOptions` (see
  [runnable-loader.ts](loading.md#runnable-loaderts--load-a-pipeline-or-process-module))
- Declared filters: `loadConfiguredFilters`, `parseFiltersConfig`, `registerConfiguredFilters`
  (deprecated), `resetConfiguredFilterCache`, `ConfiguredFilter`, `ConfiguredModuleFilter`,
  `ConfiguredBuiltinFilter` (see [configured-filters.ts](loading.md#configured-filtersts--mtjson-filters))
- Module loading: `importPipelineModule`, `ImportPipelineOptions`, `PipelineModuleLoader` (see
  [module-loader.ts](loading.md#module-loaderts--pipeline-module-imports))
