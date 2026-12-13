export {
  ANNOTATION_FACTORIES,
  ANNOTATION_KEY,
  ANNOTATION_KINDS,
  annotate,
  annotationOf,
  annotationsOf,
  category,
  decorate,
  filter,
  findAnnotation,
  isAnnotated,
  listAnnotations,
  resetAnnotationRegistry,
  tool,
  useCase,
  waypoint,
} from './annotation.js'
export {
  createConsoleLogger,
  escapeLogNewlines,
  escapeMarkdown,
  formatJsonLogLine,
  formatLogLine,
  log,
  setLogFormat,
} from './logging.js'
export type { LogFormat, LogSeverity } from './logging.js'
export * from './agent/index.js'
export { acquireListener, hostsShareListener } from './http-listener.js'
export type { ListenerFactory } from './http-listener.js'
export { Store } from './store.js'
export * from './metrics.js'
export * from './metrics-stage.js'
export { SqliteMetricsStore } from './metrics-store.js'
export type { MetricsDatabase, MetricsQuery, MetricsStatement } from './metrics-store.js'
export {
  atomicWriteFile,
  AtomicStreamWriter,
  pathExists,
  removeStaleTmpFiles,
  tmpPathFor,
  truncateFileToBytes,
} from './atomic.js'
export type { LifecycleScripts, RemoteSyncMode } from './config.js'
export {
  DEFAULT_MT_CONFIG,
  DEFAULT_REMOTE_SYNC,
  loadGlobalContext,
  parseEnvFile,
  readMtConfig,
  readMtConfigSync,
  validateRemoteConfig,
} from './config.js'
export type { ErrorPolicy, RetryStrategy } from './contexts.js'
export type { VaultProvider } from './vault.js'
export {
  addEntry,
  assertNoPlaintextEntries,
  assertVaultEntryResolvable,
  emptyVault,
  isValidEntryName,
  findPlaintextKeys,
  isSecretRef,
  isVaultProvider,
  loadVault,
  maskSecret,
  maskVault,
  parseVaultRef,
  removeEntry,
  resolveVaultRef,
  saveVault,
  vaultPaths,
  VAULT_PROVIDERS,
} from './vault.js'
export type { SecretResolver } from './vault.js'
export { registerSecretResolver, registeredSecretPrefixes, resetSecretResolvers } from './vault.js'
export type { MasterKeySource } from './secrets.js'
export {
  DEFAULT_SECRET_PASSWORD,
  DEFAULT_SECRET_WARNING,
  SECRET_REF_PREFIX,
  addSecretKey,
  createSecretStore,
  defaultSecretStorePath,
  secretsCredentialsConfigured,
  secretsDisabled,
  generateMasterKey,
  masterKeyFileTooOpen,
  masterKeyPaths,
  masterKeyStatus,
  resetMasterKeyWarnings,
  resolveMasterKey,
  writeMasterKeyFile,
  generateSecretKey,
  getSecret,
  isStoreRef,
  listSecretEntries,
  listSecretKeys,
  parseSuppliedSecretKey,
  removeSecretKey,
  resetSecretStoreCache,
  resetSecretDefaultWarning,
  rekeySecretStore,
  resolveSecretValue,
  retireSecretKey,
  rotateSecretKeys,
  rotateSecret,
  setSecret,
  useSecretKey,
} from './secrets.js'
export { getSetting } from './settings.js'
export {
  GATE_EVENT,
  gateNeedsWork,
  readGatePlan,
  resolveGate,
  resolveGateConfig,
} from './gate.js'
export type {
  GateArtifact,
  GateConfig,
  GateEventPayload,
  GateOverrides,
  GatePlan,
} from './gate.js'
export { emitEvent, subscribeBusRuns, subscribeEvent } from './event-bus.js'
export type { BusEvent, BusEventListener } from './event-bus.js'
export * from './types/domain.js'
export type {
  AddSecretKeyOptions,
  AfterInterceptor,
  Annotation,
  AnnotationFactories,
  AnnotationKind,
  AnnotationKindFactory,
  AnnotationRecord,
  AnnotationSpec,
  AroundInterceptor,
  AroundNext,
  AtomicStreamWriterOptions,
  AtomicWriteOptions,
  BalancedLineStrategyOptions,
  BalancedStrategyOptions,
  BatchMembers,
  BatchOptions,
  BatchScope,
  BeforeInterceptor,
  BufferWriter,
  BufferWriterFactory,
  BuildManifestOptions,
  CacheEntry,
  CacheOptions,
  CategoryAnnotation,
  CategoryFactory,
  CheckpointHandle,
  CheckpointNode,
  ComposableTool,
  CreateSecretStoreOptions,
  DeadLetterEntry,
  DiscoveredPipeline,
  SecretEntryInfo,
  SecretKeyInfo,
  SecretKeyringOptions,
  SecretEntry,
  Envelope,
  Exchange,
  ExchangeInput,
  ExchangeMeta,
  Filter,
  FilterAliasEntry,
  FilterAppliesTo,
  FilterContext,
  FilterDecision,
  FilterParamSpec,
  FilterParams,
  FilterPredicate,
  FilterPrepare,
  FilterRef,
  FilterStepConfig,
  FilterStepStats,
  ForkStepConfig,
  GenerateSecretKeyOptions,
  GlobalContext,
  HttpRouteHandler,
  IdAnnotation,
  IdAnnotationKind,
  InlineFilterPredicate,
  Lifecycle,
  LineStrategyOptions,
  ListenerLease,
  LoadVaultOptions,
  LogFunction,
  LogOptions,
  Logger,
  MasterKeyPaths,
  MasterKeyResolution,
  MdOutputEntry,
  MtConfig,
  ParagraphStrategyOptions,
  ParsedUri,
  PersistedExchange,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  Process,
  ProcessConfig,
  ProcessOptions,
  ProcessRunOptions,
  Qualifier,
  RekeySecretStoreOptions,
  RemoteConfig,
  RemoteSyncConfig,
  ResolvedVaultRef,
  RetryPolicy,
  RetryableError,
  RotateSecretKeysOptions,
  RotateSecretOptions,
  RunContext,
  RunEvent,
  RunEventListener,
  RunEventType,
  RunLogLevel,
  RunEvents,
  RunState,
  RunStateData,
  RunnerOptions,
  SentenceStrategyOptions,
  SetSecretInput,
  SetSecretOptions,
  Settings,
  Source,
  SourceContext,
  SplitIntoChunksOptions,
  Splitter,
  SplitterContext,
  StepInfo,
  SyncApplyOptions,
  SyncDiff,
  SyncHashCache,
  SyncManifestEntry,
  SyncOutputScopeOptions,
  SyncScopeOptions,
  Target,
  TargetContext,
  TokenSplitStrategy,
  Tool,
  ToolArg,
  ToolContext,
  ToolParams,
  UriAliases,
  Variable,
  VariableOptions,
  Vault,
  VaultEntry,
  VaultRef,
  WaypointSourceHooks,
  WaypointTargetHooks,
  WhitespaceStrategyOptions,
  WriteMasterKeyOptions,
} from './types.js'
export {
  BATCH_MEMBERS_VARIABLE,
  batchMembersOf,
  copyVariable,
  createExchange,
  findVariable,
  fromPersisted,
  getOldVariable,
  getVariable,
  hasVariable,
  hashableVariables,
  ITEM_VARIABLE,
  itemOf,
  itemsOf,
  oldItemOf,
  isEmptyValue,
  mergeVariables,
  newExchangeId,
  MD_OUTPUTS_VARIABLE,
  pushVariable,
  setVariables,
  replaceVariable,
  setVariable,
  toExchange,
  toPersisted,
  unbatchExchange,
  variable,
  withBatchMembers,
  withItem,
  withMeta,
  withVariable,
  withoutEmpty,
  withoutEphemeral,
  withoutOldAndEmpty,
  withoutVariable,
} from './exchange.js'
export {
  ChapterNode,
  ChunkNode,
  LineNode,
  ParagraphNode,
  TokenNode,
  WordNode,
  chapterBody,
  chapterBodyFromMarkdown,
  chapterTree,
  parseChapterTree,
} from './domain-tree.js'
export type {
  ChunkBodySplitter,
  DomainTreeTokenizer,
  LineBodySplitter,
  LineWordSplitter,
  ParagraphBodySplitter,
} from './domain-tree.js'
export { chapterFileMatch, chapterHeadingNumber, chapterLanguageFromDir } from './chapters.js'
export { chapterSelection, parseChapterSelection } from './chapters.js'
export type { ChapterSelectionOptions } from './chapters.js'
export {
  readBookContent,
  readChapterContent,
  readProjectText,
  resolveProjectPath,
} from './project-content.js'
export type {
  BookChapterEntry,
  BookReadResult,
  ChapterReadResult,
} from './project-content.js'
export {
  BALANCE_ALLOWED_DEVIATION,
  CHARS_PER_TOKEN_HEURISTIC,
  DECORATIVE_LINE_RE,
  DEFAULT_CHUNK_SEPARATOR,
  DEFAULT_CHUNK_TARGET,
  DEFAULT_LINE_MAX_TOKENS,
  DEFAULT_OVERLAP_CHARS,
  DEFAULT_SENTENCE_MAX_CHARS,
  SENTENCE_END_RE,
  balanceText,
  balancedLineStrategy,
  balancedStrategy,
  hasSeparators,
  heuristicTokenCount,
  isSeparatorLine,
  joinChunks,
  lineStrategy,
  overlap,
  paragraphStrategy,
  parseChunks,
  rebalance,
  rebalanceLines,
  sentenceStrategy,
  singleStrategy,
  splitIntoChunks,
  splitLineUnits,
  splitLines,
  splitParagraphUnits,
  splitReadableParts,
  splitSentenceUnits,
  stripSeparators,
  whitespaceStrategy,
} from './text-split.js'

export * from './constants-public.js'

export type { TokenCountFn } from './text-split.js'
export {
  definePipeline,
  pipe,
  defineTool,
  chain,
  defineComposableTool,
  defineSource,
  defineTarget,
  defineWaypoint,
  source,
  target,
  defineProcess,
  isPipeline,
  ProcessBuilder,
  PipelineBuilder,
  DEFAULT_BATCH_SIZE,
} from './dsl.js'
export { DEFAULT_SLOT, applyTemplate, canBindTemplate } from './slots.js'
export type { SlotTemplateOptions } from './slots.js'
export {
  applySlotBinding,
  applySlotBindings,
  bindingsForPipeline,
  loadSlotBindings,
  parseSlotName,
  parseSlotsConfig,
} from './slot-binding.js'
export type {
  LoadedSlotBinding,
  SlotBindingSettings,
  SlotBindings,
} from './slot-binding.js'
export { createBatchScope } from './batch-scope.js'
export type { LogLevel, ProcessInstall, ToolFn } from './dsl.js'
export { itemArg, metaArg, variableArg } from './tool-args.js'
export type { ItemArgConfig, MetaArgConfig, VariableArgConfig } from './tool-args.js'
export { isProcess } from './process.js'
export type { ProcessMode } from './process.js'
export { RUN_ID_COLORS, crc32Hex, createRunId, familyFromSource } from './run-id.js'
export type { RunIdColor } from './run-id.js'
export {
  RUN_EVENT_TAIL,
  collectFilterStats,
  listRunLogSources,
  parseDeadLetterLines,
  parseRunEventLines,
  readRunEventTail,
  readRunFilterStats,
} from './run-artifacts.js'
export type { RunFilterStat, RunLogSource } from './run-artifacts.js'
export { runToolCli } from './tool-cli.js'
export type { ToolCliOptions } from './tool-cli.js'
export { registry, UriRegistry, MAX_URI_ALIAS_DEPTH } from './uri.js'
export type { SchemeAliasEntry, SourceFactory, TargetFactory, UriAliasEntry } from './uri.js'
export {
  ToolAliasRegistry,
  defineToolAlias,
  listToolAliases,
  resolveToolAlias,
  toolAliases,
} from './tool-aliases.js'
export type { ToolAliasBuilder, ToolAliasEntry } from './tool-aliases.js'
export {
  FILTER_NAME_PATTERN,
  FilterRegistry,
  defineFilter,
  defineFilterAlias,
  filters,
  listFilterAliases,
  listFilters,
  parseFilterUri,
  resetFilterRegistry,
  resolveFilter,
  tryResolveFilter,
} from './filters.js'
export type { FilterAliasBuilder, FilterBuilder, FilterOverrides } from './filters.js'
export {
  defineSchemeAlias,
  defineWaypointAlias,
  listWaypointAliases,
  resolveWaypointAlias,
} from './waypoint-aliases.js'
export type { SchemeAliasBuilder, WaypointAliasBuilder } from './waypoint-aliases.js'
export { discoverPipelines } from './discovery.js'
export { derivePipelineId } from './dsl.js'
export {
  findTool,
  isTool,
  listToolMatches,
  listToolNames,
  toolsOf,
} from './tool-resolution.js'
export type { ToolMatch } from './tool-resolution.js'
export { StageError, defineStage, wrap } from './wrap.js'
export type {
  Stage,
  StageAfterInterceptor,
  StageAroundInterceptor,
  StageBeforeInterceptor,
  StageFn,
  StageHookEvent,
  StageInterceptor,
  StageNext,
  StageOutcome,
  StageResultEvent,
  WrappedChain,
} from './wrap.js'
export {
  importPipelineModule,
  isNativeAddonError,
  isPackageResolutionError,
  nativeAddonHint,
  packageResolutionHint,
  setPipelineModuleLoader,
} from './module-loader.js'
export type { ImportPipelineOptions, PipelineModuleLoader } from './module-loader.js'
export { createExplainContext } from './pipeline-explanation.js'
export { buildExplanation } from './pipeline-explanation.js'
export type { BuildExplanationOptions, ExplainContext } from './pipeline-explanation.js'
export type {
  ExplainedPipeline,
  ExplainedRunnable,
  ExplainedRuntime,
  ExplainedStep,
  PipelineExplanation,
} from './pipeline-explanation.js'
export { buildPipelineGraph } from './pipeline-graph.js'
export type {
  PipelineGraph,
  PipelineGraphBranch,
  PipelineGraphEdge,
  PipelineGraphNode,
  PipelineNodeKind,
} from './pipeline-graph.js'
export { collectPipelines, loadRunnable } from './runnable-loader.js'
export type {
  CollectPipelinesOptions,
  LoadRunnableOptions,
  Runnable,
} from './runnable-loader.js'
export {
  loadConfiguredFilters,
  parseFiltersConfig,
  registerConfiguredFilters,
  resetConfiguredFilterCache,
} from './configured-filters.js'
export type {
  ConfiguredBuiltinFilter,
  ConfiguredFilter,
  ConfiguredModuleFilter,
} from './configured-filters.js'

// Engine exports
export { RunStateMachine } from './engine/state-machine.js'
export { Runner } from './engine/runner.js'
export {
  RunLockError,
  acquireRunLock,
  getProcessStartTime,
  isProcessAliveAndMatching,
} from './engine/run-lock.js'
export type { RunLockData, RunLockOptions, RunLockHandle } from './engine/run-lock.js'
export {
  createRootCheckpoint,
  findNode,
  findFirstNonDone,
  addChild,
  markDone,
  markFailed,
  markInProgress,
  isAllDone,
  countByState,
  serializeTree,
  deserializeTree,
  walkTree,
} from './engine/checkpoint.js'
export {
  DEFAULT_MAX_BACKOFF_MS,
  getBackoff,
  isFatalError,
  parseRetryAfterMs,
  resolveRetryPolicy,
  wait,
  withRetry,
} from './engine/retry.js'
export type { PartialRetryPolicy } from './engine/retry.js'
export { Cache } from './engine/cache.js'
export { execGit } from './engine/git.js'
export { mapConcurrent } from './engine/stream.js'
// Built-in source/target registration moved to @mt/waypoint package.
// Import '@mt/waypoint' to register jsonl, md, http, hs, git schemes.

export {
  MT_VERSION,
  SYNC_PROTOCOL_VERSION,
  majorMinorVersion,
  versionsCompatible,
} from './version.js'
export {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_SYNC_EXCLUDE,
  DEFAULT_SYNC_INCLUDE,
  MAX_PROJECT_BYTES,
  MAX_REQUEST_BYTES,
  collectOutputScope,
  collectPipelineFiles,
  collectSyncScope,
  isProtectedSyncPath,
  isSafeSyncPath,
  isValidProjectId,
  matchesAnyGlob,
  matchesGlob,
  normalizeSyncPath,
  projectIdFor,
  resolveProjectId,
  walkSyncFiles,
} from './sync/scope.js'
export {
  buildManifest,
  createSyncHashCache,
  hashFile,
  manifestTotalBytes,
} from './sync/manifest.js'
export {
  diffManifest,
  diffManifests,
  hasSyncChanges,
  manifestHashMap,
} from './sync/diff.js'
export {
  SyncFileTooLargeError,
  SyncPathError,
  SyncProtectedPathError,
  SyncSymlinkError,
  deleteSyncFile,
  pruneSyncFiles,
  readSyncFile,
  resolveSyncPath,
  writeSyncFile,
} from './sync/apply.js'
