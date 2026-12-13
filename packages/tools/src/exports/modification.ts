// Modification tools and pure helpers.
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
} from '../modification/git-tools.js'
export {
  COMMIT_MESSAGE_MAX_LENGTH,
  commitTiming,
  createGitMessageCreator,
  createMetricsAround,
  gitMessageCreator,
  metricsAround,
  summarizeItem,
  type MetricsAroundOptions,
  type MetricsAroundPayload,
} from '../modification/slot-tools.js'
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
} from '../modification/schema-doc.js'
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
} from '../modification/browser-translate.js'
export {
  startBrowserTranslateServer,
  parseBrowserTranslateServerArgs,
  runBrowserTranslateServerCli,
  type BrowserTranslateServer,
  type BrowserTranslateServerArgs,
  type BrowserTranslateServerOptions,
  type BrowserTranslateServerStats,
} from '../modification/browser-translate-server.js'
export {
  createStatTranslateDict,
  statTranslateDict,
  type StatTranslateDictOptions,
} from '../modification/stat-translate-dict.js'
export {
  titleTranslator,
  createTitleTranslator,
  type TitleTranslatorInput,
  type TitleTranslatorOutput,
  type TitleTranslatorOptions,
  type TitleTranslatorSlot,
  type TitleTranslatorState,
} from '../modification/title-translator.js'
export {
  paragraphTranslator,
  createParagraphTranslator,
  type ParagraphTranslatorInput,
  type ParagraphTranslatorOutput,
  type ParagraphTranslatorOptions,
  type ParagraphTranslatorSlot,
  type ParagraphTranslatorState,
} from '../modification/paragraph-translator.js'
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
} from '../modification/batch-packet.js'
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
} from '../modification/title-packet.js'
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
} from '../modification/md-formatter.js'
export {
  toMarkdown,
  toMarkdownTool,
  recordToMarkdown,
  type ToMarkdownInput,
} from '../modification/to-markdown.js'
export {
  readChapterDoc,
  writeChapterDoc,
  termsOfBody,
  toChapterBody,
  chapterDoc,
  chapterDocBuild,
  chapterDocEmit,
  ChapterDocNode,
  ChapterMetadata,
  type ChapterBodyInput,
  type ChapterDoc,
} from '../modification/chapter-doc.js'
export { serializeTerms, termsFrontmatter } from '../modification/chapter-doc-frontmatter.js'
export {
  VAR_BOOK,
  bookCompiler,
  bookCompilerBuild,
  bookCompilerValidate,
  bookCompilerEmit,
  checkBookWordCount,
  assertBookWordCount,
  BookWordCountError,
  type BookDoc,
  type BookTocEntry,
  type BookWarning,
  type BookWarningCode,
  type BookWordCountCheck,
  type BookCompilerInput,
  type BookCompilerOptions,
  type ChapterInput,
} from '../modification/book-compiler.js'
export {
  analyzeOutputs,
  createAnalyzeOutputs,
  type AnalyzeOutputsOptions,
} from '../modification/analyze-outputs.js'
export {
  createTranslateOutputs,
  type TranslateOutputsOptions,
} from '../modification/translate-outputs.js'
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
} from '../modification/proofread.js'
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
} from '../modification/sft-triples.js'
export {
  datasetSplit,
  splitDataset,
  hashBucket,
  DEFAULT_VAL_PERCENT,
  type DatasetSplitOptions,
  type DatasetSplitOutput,
  type DatasetSplitStats,
  type DatasetSplitResult,
} from '../modification/dataset-split.js'
export {
  datasetCard,
  buildDatasetCard,
  resolveCardStats,
  estimateTokens,
  DEFAULT_LICENCE_NOTE,
  DEFAULT_INTENDED_USE,
  type DatasetCardStats,
  type ResolvedDatasetCardStats,
} from '../modification/dataset-card.js'
export * from '../modification/book-outputs.js'
export * from '../modification/preprocess.js'
export * from '../modification/batch-title-translator.js'
export {
  createPasteChapterTitle,
  type CreatePasteChapterTitleOptions,
  type PasteChapterTitleInput,
} from '../modification/paste-chapter-title.js'
export { titlesToPasteInputs } from '../modification/translate-title-inputs.js'
export {
  createRuTitleFromChapterDoc,
  type RuTitleFromChapterDocOptions,
} from '../modification/ru-title-from-chapter-doc.js'
