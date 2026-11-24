export { TOOL_CATEGORIES, type ToolCategory } from './annotation-categories.js'

export {
  createGitStage,
  createGitReset,
  createGitCommit,
  gitStage,
  gitReset,
  gitCommit,
  type GitStageOptions,
  type GitResetOptions,
  type GitCommitOptions,
} from './modification/git-tools.js'

export {
  readDoc,
  writeDoc,
  parseCsvRows,
  formatCsv,
  schemaDocWriter,
  schemaDocBuild,
  schemaDocEmit,
  type ChapterDocWarning,
  type SchemaDocEnvelope,
  type SchemaDocMetadata,
} from './modification/schema-doc.js'

export {
  chatCompletion,
  runPrompt,
  chatCompletionSingle,
  resolveRouterUrl,
  type ChatCompletionOptions,
  type ChatMessage,
  type ChatCompletionInput,
  type ChatCompletionOutput,
  type PromptInput,
  type PromptOutput,
} from './core/openrouter-tool.js'

export {
  readChapter,
  chapterVars,
  renderPrompt,
  stripCodeFence,
  parseEntityRows,
  parseWordList,
  parseMetadataRow,
  roundTripIssue,
  metadataGroundTruth,
  type ChapterSource,
} from './normalization/schema/doc.js'

export {
  runPromptWithRetry,
  resolveLlmOptions,
  attemptMeta,
  DEFAULT_LLM_MODEL,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_ROUTER_URL,
  type SchemaDocLlmOptions,
  type SchemaDocLlmCall,
  type PromptValidation,
  type PromptRetryOptions,
  type PromptRetryResult,
  type LlmAttemptMeta,
} from './normalization/schema/llm.js'

export {
  summaryTool,
  createSummaryTool,
  SUMMARY_SYSTEM_PROMPT,
  SUMMARY_USER_PROMPT,
  defaultSummarySystemPrompt,
  notesSummaryTool,
  createNotesSummaryTool,
  renderSummaryNotes,
  DEFAULT_NOTE_COUNT,
  type NotesSummaryOptions,
  type SummaryChunkOptions,
  type SummaryChunkMode,
} from './normalization/schema/summary.js'

export {
  loadBundledPrompt,
  listBundledPrompts,
  type BundledPromptName,
} from './core/bundled-prompts.js'
export {
  PROMPT_WORK_MODES,
  wrapPromptInput,
  composePromptBlocks,
  buildLlmPrompt,
  parseStructuredReply,
  extractXmlResultEntries,
  extractPropertiesEntries,
  StructuredReplyParseError,
  type PromptWorkMode,
  type StructuredReplyMode,
  type StructuredReplyEntry,
  type PropertiesExtractionOptions,
  type PromptBlockComposition,
  type ComposePromptBlocksOptions,
  type BuildLlmPromptInput,
} from './core/prompt-blocks.js'

export {
  entitiesTool,
  createEntitiesTool,
  ENTITIES_SYSTEM_PROMPT,
  ENTITIES_USER_PROMPT,
  type SchemaEntity,
} from './normalization/schema/entities.js'

export {
  schemaTool,
  createSchemaTool,
  SCHEMA_SYSTEM_PROMPT,
  SCHEMA_USER_PROMPT,
} from './normalization/schema/schema.js'

export {
  metadataTool,
  createMetadataTool,
  METADATA_SYSTEM_PROMPT,
  METADATA_USER_PROMPT,
} from './normalization/schema/metadata.js'

export {
  vocabularyTool,
  createVocabularyTool,
  VOCABULARY_SYSTEM_PROMPT,
  VOCABULARY_USER_PROMPT,
} from './normalization/schema/vocabulary.js'

export {
  runExtractor,
  type ExtractorSpec,
  type ExtractorRun,
} from './normalization/schema/extractor.js'

export {
  translateText,
  createTranslateText,
  createTranslateGate,
  translateNormalize,
  translateToOutput,
  routerTranslateCall,
  type TranslateInput,
  type TranslateOutput,
  type TranslateToolConfig,
  type TranslateTextOptions,
  type TranslateChunkMode,
} from './core/translate-text.js'

export {
  browserTranslate,
  createBrowserTranslate,
  createHeadlessGoogleEngine,
  createRemoteGoogleEngine,
  resolveChromePath,
  buildTranslatePage,
  splitTranslationChunks,
  type BrowserTranslateEngine,
  type BrowserTranslateInput,
  type BrowserTranslateOptions,
  type BrowserTranslateOutput,
  type RemoteBrowserTranslateEngineOptions,
  type TranslationChunk,
} from './modification/browser-translate.js'

export {
  startBrowserTranslateServer,
  parseBrowserTranslateServerArgs,
  runBrowserTranslateServerCli,
  type BrowserTranslateServer,
  type BrowserTranslateServerArgs,
  type BrowserTranslateServerOptions,
  type BrowserTranslateServerStats,
} from './modification/browser-translate-server.js'

export {
  OpenRouterPool,
  OpenRouterPoolSupplier,
  applyPoolError,
  sharedPoolFor,
  type OpenRouterClient,
  type OpenRouterPoolConfig,
} from './core/openrouter-pool.js'

export {
  chapterValidator,
  forbiddenCharDetector,
  typoFinder,
  markdownFormatter,
  type FinderInput,
  type FinderOutput,
  type EntityNormalizerInput,
  type EntityNormalizerOutput,
  type MarkdownFormatterInput,
  type MarkdownFormatterOutput,
} from './verification/chapter-validator.js'

import type { FinderInput as FI, FinderOutput as FO } from './verification/chapter-validator.js'
/** @deprecated use FinderInput */
export type FixerInput = FI
/** @deprecated use FinderOutput */
export type FixerOutput = FO

export { wordCounter } from './normalization/word-counter.js'

export {
  textNormalizer,
  createTextNormalizer,
  normalizeText,
  type TextNormalizerOptions,
} from './normalization/text-normalizer.js'
export {
  tokenCounter,
  tokenCounterBatch,
  tokenCounterBatchCached,
  countTextTokens,
} from './normalization/token-counter.js'

export {
  chunkClean,
  createChunkClean,
  chunkSplit,
  createChunkSplit,
  stripSeparators,
  splitIntoChunks,
  joinChunks,
  parseChunks,
  resolveChunkSize,
  tokenizeChunk,
  tokenizeChunkDetailed,
  DEFAULT_CHUNK_SEPARATOR,
  VAR_CHUNK_COUNT,
  VAR_CHUNK_SEPARATOR,
  type ChunkCleanOptions,
  type ChunkSplitOptions,
  type ChunkSizeOptions,
  type ChunkToken,
  type SplitIntoChunksOptions,
  type TokenEncoding,
  type TokenizeChunkOptions,
  type TokenizeChunkResult,
} from './normalization/token-splitter.js'

export {
  glossaryExtractor,
  createGlossaryExtractor,
  buildGlossary,
  extractCandidates,
  guessType,
  slugify,
  parseGlossary,
  serializeGlossary,
  mergeReportedTerms,
  chapterNumberOf,
  seedCandidates,
  mergeExtractedEntries,
  applyRelations,
  coOccurrenceRelations,
  recountGlossary,
  sortGlossary,
  uniqueId,
  type GlossaryChapter,
  type GlossaryCandidate,
  type GlossaryExtractOptions,
  type GlossaryExtractorToolOptions,
  type GlossaryRelations,
  type GlossaryRelationsOptions,
  type GlossaryEnrichOptions,
} from './normalization/glossary-extractor.js'
export {
  buildGlossaryGraph,
  findReferences,
  serializeGlossaryGraph,
  parseGlossaryGraph,
  type GlossaryGraph,
  type GlossaryGraphNode,
  type GlossaryGraphEdge,
  type GlossaryEdgeKind,
} from './normalization/glossary-graph.js'
export {
  createHeuristicNerBackend,
  heuristicNerBackend,
  type NerBackend,
  type NerCandidate,
  type NerKind,
} from './normalization/ner-candidates.js'
export {
  createNamedEntityRecognizer,
  createHeuristicEntityBackend,
  heuristicEntityBackend,
  createCompromiseNerBackend,
  createOpenNlpNerBackend,
  openNlpModelsFromEnv,
  createCandidateNerBackend,
  createNamedEntityTool,
  namedEntityTool,
  type NerBackend as EntityNerBackend,
  type NerEntity,
  type NamedEntityRecognizer,
  type NamedEntityRecognizerOptions,
  type NamedEntityToolOptions,
  type OpenNlpNerBackendOptions,
} from './normalization/named-entity-recognizer.js'
export {
  GLOSSARY_PROMPTS,
  extractGlossaryWithLlm,
  relateTermWithLlm,
  enrichTermWithLlm,
  mapCategory,
  parseGlossaryEntries,
  parseNameRelations,
  type LlmGlossaryEntry,
  type LlmNameRelation,
  type GlossaryLlmOptions,
} from './normalization/glossary-llm.js'
export {
  statFreq,
  defineStatFreq,
  createStatFreq,
  buildStatFreqReport,
  splitStatSentences,
  tokenizeWords,
  cmpTerm,
  type StatFreqOptions,
  type StatFreqReport,
  type StatFreqWord,
  type StatFreqSentence,
  type StatFreqNgram,
  type StatFreqTopEntry,
  type StatFreqKind,
} from './normalization/stat-freq.js'
export {
  statDict,
  defineStatDict,
  createStatDict,
  buildStatDict,
  selectStatDictCandidates,
  isStatFreqReport,
  type StatDictOptions,
  type StatDictCandidate,
  type StatDictSelectOptions,
} from './normalization/stat-dict.js'
export {
  createStatTranslateDict,
  statTranslateDict,
  type StatTranslateDictOptions,
} from './modification/stat-translate-dict.js'
export {
  termTagger,
  tagTerms,
  stripTerms,
  countTerms,
  compileTermMatcher,
  mapProse,
  type GenderEvidence,
  type Glossary,
  type GlossaryTerm,
  type GlossaryTermType,
  type TermMatcher,
  type TermTimelineEntry,
} from './normalization/term-tagger.js'
export {
  buildTranslationPrompt,
  cleanTranslation,
  joinReplyLines,
  termIdsIn,
  parseReportedTerms,
  wrapTranslationInput,
  TRANSLATE_TEMPLATE_VARS,
  TRANSLATE_ALLOWED_TEMPLATE_VARS,
  TRANSLATE_WORK_MODES,
  type ReportedTerm,
  type TranslateWorkMode,
  type TranslationPrompt,
  type TranslationPromptInput,
} from './normalization/translation-prompt.js'
export {
  parseTranslationReply,
  TranslationReplyParseError,
  type ParsedTranslation,
} from './normalization/translation-reply.js'
export {
  resolveTermAtChapter,
  resolveGlossaryAtChapter,
  genderFlipsAt,
  validateTimeline,
  verifyEvidenceQuotes,
  type GenderFlipEntry,
  type ResolvedTermState,
  type TimelineIssue,
  type TimelineIssueCode,
} from './normalization/term-timeline.js'
export {
  lineParityLinter,
  createLineParityLinter,
  lintLineParity,
  LineParityError,
  parityFeedback,
  type LineParityInput,
  type ParityIssue,
  type ParityIssueCode,
  type ParitySeverity,
  type LineParityOptions,
  type LineParityLinterOptions,
  type LineParityReport,
} from './verification/line-parity-linter.js'
export {
  chapterDocLinter,
  createChapterDocLinter,
  type ChapterDocLintOptions,
} from './verification/chapter-doc-linter.js'
export {
  lintPromptTemplate,
  lintPromptSet,
  lintTranslatePromptSet,
  type PromptIssue,
  type PromptLintOptions,
  type PromptSetLintOptions,
} from './verification/prompt-linter.js'
export {
  statProofread,
  createStatProofread,
  checkTermConsistency,
  checkTranslatedShare,
  buildProofreadReport,
  proofreadFeedback,
  StatProofreadError,
  type ProofreadIssue,
  type ProofreadIssueKind,
  type ProofreadReport,
  type StatProofreadOptions,
} from './verification/stat-proofread.js'
export {
  heuristicSummaryTool,
  createHeuristicSummaryTool,
  summarizeHeuristic,
  splitSentences,
  chapterTitle,
  type HeuristicSummaryOptions,
} from './normalization/heuristic-summary.js'

export { chapterIndexer } from './normalization/chapter-indexer.js'

export { tokenSplitter } from './normalization/text-splitter.js'

export {
  createTokenSplitter,
  withStrategy,
  paragraphStrategy,
  lineStrategy,
  whitespaceStrategy,
  sentenceStrategy,
  singleStrategy,
  balancedStrategy,
  balancedLineStrategy,
  balanceText,
  overlap,
  rebalance,
  rebalanceLines,
  countTokens,
  heuristicTokenCount,
  splitParagraphUnits,
  splitLineUnits,
  splitSentenceUnits,
  splitReadableParts,
  DEFAULT_MAX_TOKENS,
  DEFAULT_CHUNK_TARGET,
  type TokenSplitter,
  type TokenSplitterOptions,
  type TokenSplitStrategy,
  type TokenCountFn,
  type ParagraphStrategyOptions,
  type LineStrategyOptions,
  type WhitespaceStrategyOptions,
  type SentenceStrategyOptions,
  type BalancedStrategyOptions,
  type BalancedLineStrategyOptions,
  createSeriesSplitter,
  seriesSplitter,
  createSeriesSplitTool,
  seriesSplitTool,
  type SeriesSplitOptions,
} from './normalization/text-splitter.js'

export {
  chunkSplitter,
  paragraphSplitter,
  lineSplitter,
  wordSplitter,
  chunkTokenSplitter,
} from './normalization/entity-splitters.js'

export {
  titleTranslator,
  paragraphTranslator,
  createTitleTranslator,
  createParagraphTranslator,
  type TitleTranslatorInput,
  type TitleTranslatorOutput,
  type ParagraphTranslatorInput,
  type ParagraphTranslatorOutput,
  type TitleTranslatorOptions,
  type ParagraphTranslatorOptions,
  type TitleTranslatorSlot,
  type ParagraphTranslatorSlot,
  type TitleTranslatorState,
  type ParagraphTranslatorState,
} from './modification/chapter-translator.js'

export {
  createBatchApply,
  createBatchCollect,
  createEntryPacketParser,
  createEntryTranslator,
  findMemberEntry,
  type BatchApplyOptions,
  type BatchCollectOptions,
  type BatchEntry,
  type EntryPacketParserOptions,
  type EntryTranslatorOptions,
} from './modification/batch-packet.js'

export {
  createSchemaTitles,
  createDictionaryTitleTranslator,
  createTitlePacketParser,
  createApplyTranslatedTitle,
  dictionaryTranslateTitle,
  type ChapterTitle,
  type SchemaTitlesOptions,
  type DictionaryTitleTranslatorOptions,
  type TitlePacketParserOptions,
  type ApplyTranslatedTitleOptions,
} from './modification/title-packet.js'

export {
  formatMarkdown,
  formatString,
  mdFormatter,
  mdFormatterTool,
  type FormatOptions,
  type FormatResult,
  type FormattedFile,
  type MdFormatterInput,
  type MdFormatterOutput,
} from './modification/md-formatter.js'

export {
  buildProcessor,
  collectMarkdownFiles,
  parseMarkdown,
  readMarkdownFile,
  DEFAULT_EXCLUDES,
  type OrderedListStyle,
  type WrapMode,
} from './normalization/remark-processor.js'

export {
  isDirectory,
  readDirectory,
  readTextFile,
  readTextFileSync,
} from './core/fs-read.js'

export { atomicWriteFile, ensureParentDir } from './core/fs-write.js'

export {
  createWaitForFile,
  waitForFile,
  type WaitForFileOptions,
} from './core/wait-for-file.js'

export {
  VAR_DOCKER_COMPOSE,
  dockerComposeEmitter,
  type DockerComposeEmitterOptions,
  type DockerComposeOutput,
  type DockerComposeService,
  type DockerComposeServicePreset,
} from './core/docker-compose.js'

export {
  LanguageToolClient,
  LanguageToolError,
  languagetoolHealth,
  resolveLanguageToolConfig,
  type CheckOptions,
  type LanguageToolCheckResponse,
  type LanguageToolConfig,
  type LanguageToolContext,
  type LanguageToolHealth,
  type LanguageToolLevel,
  type LanguageToolMatch,
  type LanguageToolReplacement,
  type LanguageToolRequestOptions,
  type LanguageToolRule,
  type LanguageToolRuleCategory,
  type LanguageToolSoftware,
  type NormalizedIssue,
} from './core/languagetool.js'

export {
  chunkText,
  dedupeIssues,
  mapMatchToIssue,
  type ChunkTextOptions,
  type TextChunk,
} from './core/languagetool-chunker.js'

export {
  createDockerRunner,
  languagetoolInstall,
  languagetoolInstallTool,
  VAR_LT_SERVER,
  type DockerCommandResult,
  type DockerRunner,
  type LanguageToolInstallOptions,
  type LanguageToolInstallResult,
} from './core/languagetool-install.js'

export {
  languagetoolCheck,
  languagetoolCheckTool,
  VAR_LT_ISSUES,
  type LanguageToolCheckOptions,
  type LanguageToolCheckerInfo,
  type LanguageToolReport,
} from './verification/languagetool-check.js'

export {
  DEFAULT_LT_CHUNK_OVERLAP,
  DEFAULT_LT_CONCURRENCY,
  DEFAULT_LT_IMAGE,
  DEFAULT_LT_JAVA_XMS,
  DEFAULT_LT_JAVA_XMX,
  DEFAULT_LT_LANGUAGE,
  DEFAULT_LT_LEVEL,
  DEFAULT_LT_MAX_CHARS,
  DEFAULT_LT_MEM_LIMIT,
  DEFAULT_LT_PORT,
  DEFAULT_LT_TIMEOUT_MS,
  DEFAULT_LT_URL,
} from './constants.js'

export {
  markdownStats,
  markdownOutline,
  stripFrontmatter,
  markdownStatsTool,
  markdownOutlineTool,
  markdownStripFrontmatter,
  type MarkdownStats,
  type MarkdownStatsOutput,
  type MarkdownStripOutput,
  type MarkdownToolInput,
  type MarkdownOutlineOutput,
  type OutlineEntry,
} from './normalization/markdown-tool.js'

export {
  toMarkdown,
  toMarkdownTool,
  recordToMarkdown,
  type ToMarkdownInput,
} from './modification/to-markdown.js'

export {
  readChapterDoc,
  writeChapterDoc,
  toChapterBody,
  chapterDoc,
  chapterDocBuild,
  chapterDocEmit,
  ChapterDocNode,
  ChapterMetadata,
  type ChapterBodyInput,
  type ChapterDoc,
} from './modification/chapter-doc.js'

export {
  VAR_BOOK,
  bookCompiler,
  bookCompilerBuild,
  bookCompilerValidate,
  bookCompilerEmit,
  type BookDoc,
  type BookTocEntry,
  type BookWarning,
  type BookWarningCode,
  type BookCompilerInput,
  type BookCompilerOptions,
  type ChapterInput,
} from './modification/book-compiler.js'

export {
  VAR_MD_OUTPUTS,
  appendMdOutput,
  mdOutputEmitter,
  type MdOutputEmitterConfig,
} from './core/md-outputs.js'

// --- LLM toolkit (client, config, prompts, context window, gate) ---
export {
  type LlmMessage,
  type LlmRequest,
  type LlmResponse,
  type LlmUsage,
  type LlmClient,
  type LlmResponseFormat,
  type LlmTransport,
  type LlmHttpRequest,
  type LlmHttpResponse,
  type OpenAiCompatOptions,
  type AnthropicOptions,
  type CacheLike,
  type CreateLlmClientDeps,
  OpenAiCompatClient,
  AnthropicClient,
  fetchTransport,
  createAdapter,
  createLlmClient,
} from './core/llm-client.js'

export {
  createOpenAiSdkClient,
  createAnthropicSdkClient,
  createSdkAdapter,
  defaultTransportKind,
  isSdkPackageAvailable,
  mapSdkError,
  setSdkPackageAvailableForTests,
  type OpenAiSdkClientOptions,
  type AnthropicSdkClientOptions,
} from './core/llm-sdk-transports.js'

export {
  withTimeout,
  withLlmRetry,
  withCache,
  cacheableRequest,
  type LlmRetryOptions,
  type LlmCacheOptions,
} from './core/llm-decorators.js'

export {
  LlmError,
  LlmRateLimitError,
  LlmAuthError,
  LlmQuotaError,
  LlmContextLengthError,
  LlmServerError,
  LlmNetworkError,
  LlmTimeoutError,
  LlmAbortError,
  LlmRequestError,
  LlmParseError,
  classifyHttpError,
  isRetryableLlmError,
} from './core/llm-errors.js'

export {
  LLM_PROVIDERS,
  DEFAULT_RETRY,
  DEFAULT_TIMEOUT_MS,
  resolveLlmConfig,
  resolveLlmConfigFromCtx,
  exchangeConfigBag,
  VAR_CONTEXT,
  VAR_CONTEXT_WINDOW,
  VAR_LLM,
  VAR_PROMPTS,
  redactLlmConfig,
  readCtx,
  type LlmProvider,
  type LlmConfigLayer,
  type LlmTransportKind,
  type ResolvedLlmConfig,
  type ResolveLlmConfigArgs,
  type CtxView,
} from './core/llm-config.js'

export {
  PromptVariableError,
  PromptNotFoundError,
  renderTemplate,
  templateVars,
  registerPrompt,
  getDefaultPrompt,
  listPrompts,
  resolvePrompt,
  resolvePromptTemplate,
  promptEnvName,
  promptSourcesFromCtx,
  type PromptTemplate,
  type PromptSources,
  type PromptSource,
} from './core/llm-prompts.js'

export {
  contextWindow,
  contextShrink,
  createContextWindow,
  createFitter,
  fitMessages,
  resolveContextConfig,
  resolveStrategy,
  registerShrinkStrategy,
  shrinkStrategies,
  modelContextLimit,
  MODEL_CONTEXT_LIMITS,
  parseContextLimits,
  type ModelContextLimitEntry,
  type LastMessageStrategy,
  truncateLines,
  truncateTail,
  truncateHead,
  dropOldest,
  dropMiddle,
  slidingWindow,
  summarize,
  DEFAULT_STRATEGIES,
  type ShrinkStrategy,
  type ShrinkBudget,
  type ShrinkHelpers,
  type StrategySpec,
  type StrategyFactory,
  type ContextWindowRecord,
  type ContextWindowOptions,
  type ContextWindowItem,
  type ContextConfigLayer,
  type ResolvedContextConfig,
  type FitOptions,
  type Fitter,
} from './core/llm-context.js'

export {
  adaptiveSemanticChunks,
  DEFAULT_OUTPUT_RESERVE,
  estimateOverhead,
  groupItemsToBudget,
  processChunks,
  processTextInChunks,
  resolveChunkBudget,
  shouldChunkText,
  withTextChunks,
  runChunkedText,
  resolvePromptBudget,
  toChunkRecord,
  estimateReasoningReserve,
  VAR_CHUNK_PROCESSOR,
  type ChunkBudget,
  type ChunkBudgetInput,
  type SemanticUnit,
  type SemanticChunkOptions,
  type ChunkProcessOptions,
  type TextChunkOptions,
  type ChunkGroupOptions,
  type ChunkProcessorRecord,
  type ChunkedToolOptions,
  type ChunkMode,
  type ChunkModeOptions,
  type ChunkRecord,
  type ChunkedRunArgs,
  type ChunkedRunResult,
} from './core/chunk-processor.js'

export {
  fetchWithRetry,
  isRetryableStatus,
  retryDelayMs,
  type RetryRequest,
} from './core/http-retry.js'

export {
  createLimiter,
  type Limiter,
  type LimiterOptions,
} from './core/limiter.js'

export {
  createLruCache,
  type LruCache,
  type LruCacheOptions,
} from './core/lru-cache.js'

export { positiveInteger, nonNegativeInteger, errorMessage } from './core/values.js'

export {
  createLlmGate,
  llmGate,
  llmPrepare,
  llmFit,
  llmCall,
  llmParse,
  llmEmit,
  runLlmCall,
  extractJson,
  mockLlmCall,
  mockLlmClient,
  type GateInput,
  type GateState,
  type GateSlot,
  type GateOutput,
  type LlmGateOptions,
  type MockSource,
  type MockAnswer,
  type MockLlmClient,
  type MockLlmCall,
  VAR_LLM_USAGE,
} from './core/llm-gate.js'

export {
  createLlmTranslate,
  llmTranslate,
  type LlmTranslateInput,
  type LlmTranslateOutput,
} from './core/llm-translate.js'

export { openrouterFree, OPENROUTER_FREE_LLM } from './core/openrouter-free.js'

export {
  openrouterPool,
  VAR_OPENROUTER_POOL,
  createOpenrouterPool,
  resetOpenrouterPoolPins,
  getOpenrouterPoolPin,
  OPENROUTER_POOL_DEFAULT_MODELS,
  type OpenrouterPoolOptions,
  type OpenrouterPoolMeta,
  type PinStrategy,
} from './core/openrouter-pool-tool.js'

export {
  listRouterModels,
  ROUTER_FREE_MODEL,
  type RouterModelInfo,
  type RouterModelsOptions,
} from './core/router-models.js'

export {
  ollamaTool,
  ollamaApiRoot,
  ollamaHealth,
  listOllamaModels,
  OLLAMA_LLM,
  OLLAMA_DEFAULTS,
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
  type OllamaHealth,
  type OllamaModelInfo,
  type OllamaRequestOptions,
} from './core/ollama-tool.js'

export {
  LLM_TOOLS,
  readLlmConfig,
  pickLlmTool,
  mockLlmChoice,
  type LlmTool,
  type LlmConfig,
  type LlmChoice,
  type PickLlmToolOptions,
} from './core/llm-picker.js'

export {
  mockLlm,
  installLlmProvider,
  uninstallLlmProvider,
  getInstalledLlmProvider,
  resolveProcessLlm,
  resetProcessLlm,
  type InstalledLlmProvider,
  type MockLlmOptions,
} from './core/llm-install.js'

export {
  toChapterRecord,
  chapterRecordMapper,
  lineTextToMarkdown,
  unwrapMarkdownText,
  type RawChapter,
  type ChapterRecord,
} from './normalization/chapter-record.js'
export {
  createLlmTypoFix,
  LLM_TYPO_FIX_PROMPT,
  type LlmTypoFixOptions,
} from './normalization/llm-typo-fix.js'
export {
  createLlmSummaryWithFallback,
  type LlmSummaryToolOptions,
} from './normalization/llm-summary.js'
export { readGlossaryFile } from './normalization/glossary-extractor.js'
export {
  analyzeOutputs,
  createAnalyzeOutputs,
  type AnalyzeOutputsOptions,
} from './modification/analyze-outputs.js'
export {
  onlyChapters,
  translateConcurrency,
  DEFAULT_TRANSLATE_BLOCK_LINES,
  TRANSLATE_BLOCK_LINES_SAFE_MAX,
  translateBlockLines,
  translateBlockLinesWarning,
  resolveTranslateBodyConfig,
  TRANSLATE_MAX_TOKENS_LINE,
  TRANSLATE_MAX_TOKENS_BLOCK,
  TRANSLATE_MAX_TOKENS_CAP,
  type TranslateBodyOptions,
  type TranslateBodyConfig,
  loadGlossaryOrEmpty,
  loadChapterSummary,
  createGlossaryTitleTranslator,
  chaptersToTitleInputs,
  createChapterBodyTranslator,
  translateTaggedChapter,
  titleOf,
  TITLE_RULES,
  type GlossaryTitleTranslatorOptions,
  type ChapterBodyTranslatorOptions,
  type TranslateLinesOptions,
} from './normalization/translation-stage.js'
export {
  SCORED_MAX_CANDIDATES,
  SCORED_DEFAULT_MAX_CANDIDATES,
  SCORED_DEFAULT_MIN_GAP,
  scoredEnabled,
  resolveScoredBudget,
  scoreCandidateReply,
  extractCandidateLines,
  candidateLabel,
  buildScoredCandidateCall,
  createScoredLlmStage,
  defaultScoredMetricSink,
  type ScoredBudget,
  type CandidateSpec,
  type CandidateScore,
  type CandidateScoreInput,
  type CandidateScorer,
  type ScoredMetricRow,
  type ScoredMetricSink,
  type ScoredCandidateResult,
  type ScoredResult,
  type ScoredAskInfo,
  type ScoredLlmStageOptions,
  type ScoredLlmStage,
} from './normalization/scored-stage.js'
export {
  DEFAULT_SOFT_WEIGHTS,
  scoreCandidate,
  pickBest,
  hashPrompt,
  appendCandidateReport,
  readCandidateReport,
  buildCandidateReport,
  type CandidateStage,
  type CandidateResult,
  type CandidateGateCode,
  type CandidateScoreComponents,
  type SoftWeights,
  type ScoreOptions,
  type CandidateEvaluation,
  type RejectedCandidate,
  type PickResult,
  type CandidateReportRow,
  type CandidateReportEntry,
} from './quality/scored-candidates.js'
export { chapterPairsLinter } from './verification/chapter-pairs-linter.js'
export {
  createTranslateOutputs,
  type TranslateOutputsOptions,
} from './modification/translate-outputs.js'
export {
  ruGrammarTool,
  createRuGrammarTool,
  inferRuGrammar,
  declineRu,
  declineAllRu,
  validateRuInflection,
  inferRuGrammarForGlossary,
  RU_CASES,
  type RuGender,
  type RuDeclension,
  type RuCase,
  type RuNumber,
  type RuEndings,
  type RuGrammar,
  type RuDeclensionTable,
  type RuGrammarIssue,
  type RuGrammarReport,
  type RuGrammarToolOptions,
} from './normalization/ru-grammar.js'

export {
  proofreadTool,
  createProofreadTool,
  proofreadXmlTool,
  createProofreadXmlTool,
  proofreadPropertiesTool,
  createProofreadPropertiesTool,
  PROOFREAD_SYSTEM_PROMPT,
  PROOFREAD_USER_PROMPT,
  PROOFREAD_PROPERTIES_SYSTEM_PROMPT,
  PROOFREAD_PROPERTIES_USER_PROMPT,
  type ProofreadOptions,
  type ProofreadXmlOptions,
  type ProofreadMeta,
  type ProofreadChunkOptions,
  type ProofreadChunkMode,
} from './modification/proofread.js'

export {
  installStubs,
  stubTranslator,
  stubSchemaEmit,
  stubTitleTranslateSlot,
  stubParagraphTranslateSlot,
} from './stubs/index.js'

export * from '@mt/core'

export {
  VAR_CONSTANTS,
  resolveTunedNum,
  resolveTunedStr,
  type ConstantsEnv,
} from './resolve-constants.js'

export {
  sftTriples,
  buildSftTriples,
  isPromptEcho,
  type ChatRole,
  type ChatTurn,
  type ChatTriple,
  type SftDropReason,
  type SftTriplesStats,
  type SftTriplesResult,
} from './modification/sft-triples.js'

export {
  parallelPairs,
  buildParallelPairs,
  splitParagraphs,
  pairId,
  MIN_PARALLEL_ALIGNMENT,
  ParallelPairsError,
  type ParallelChapter,
  type ParallelPair,
  type ParagraphDropStats,
  type ParagraphSplit,
  type ParallelPairsStats,
  type ParallelPairsResult,
} from './normalization/parallel-pairs.js'

export {
  datasetSplit,
  splitDataset,
  hashBucket,
  DEFAULT_VAL_PERCENT,
  type DatasetSplitOptions,
  type DatasetSplitOutput,
  type DatasetSplitStats,
  type DatasetSplitResult,
} from './modification/dataset-split.js'

export {
  datasetCard,
  buildDatasetCard,
  resolveCardStats,
  estimateTokens,
  DEFAULT_LICENCE_NOTE,
  DEFAULT_INTENDED_USE,
  type DatasetCardStats,
  type ResolvedDatasetCardStats,
} from './modification/dataset-card.js'

// Book-stage tools and pure helpers (moved from the former @mt/bookkit package).
export * from './core/json-format.js'
export * from './normalization/chapter-stats.js'
export * from './normalization/chapter-split.js'
export * from './normalization/glossary-index.js'
export * from './normalization/vocabulary-report.js'
export * from './normalization/entity-projection.js'
export * from './normalization/summary-bullets.js'
export * from './verification/chapter-quality.js'
export * from './modification/book-outputs.js'
export * from './modification/preprocess.js'
export * from './modification/batch-title-translator.js'

// Side-effect import — registers the built-in tool aliases declared in builtin-aliases.ts.
import './builtin-aliases.js'
