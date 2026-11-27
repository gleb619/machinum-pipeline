/**
 * Building blocks of the EN->RU chapter translate stage (titles + line by line body).
 * Layout convention under `chaptersDir`: `glossary.json`, `schema/chapter<N>.summary.md`.
 *
 * Implementation lives in `./translation-stage/`; this module keeps the historical import path
 * and export surface.
 */
export { pinnedTerms, translateTaggedChapter } from './translation-stage/chapter.js'
export {
  DEFAULT_TRANSLATE_BLOCK_LINES,
  TRANSLATE_BLOCK_LINES_SAFE_MAX,
  TRANSLATE_MAX_TOKENS_BLOCK,
  TRANSLATE_MAX_TOKENS_CAP,
  TRANSLATE_MAX_TOKENS_LINE,
  type TranslateBodyConfig,
  type TranslateBodyOptions,
  DEFAULT_TRANSLATE_BUDGET_MAX_CHARS,
  TRANSLATE_CHARS_PER_TOKEN,
  type TranslateBudget,
  type TranslateBudgetOptions,
  onlyChapters,
  resolveSlotsTokenBudget,
  resolveTranslateBodyConfig,
  resolveTranslateBudget,
  translateBlockLines,
  translateBlockLinesWarning,
  translateConcurrency,
} from './translation-stage/config.js'
export {
  DEFAULT_CONTEXT_SLOTS,
  type ResolvedContextSlot,
  type TranslateContextSlotSpec,
  capTextTokens,
  resolveContextSlots,
  shrinkContextSlots,
} from './translation-stage/context-slots.js'
export type {
  TranslateChapterStats,
  TranslateLinesOptions,
} from './translation-stage/lines.js'
export {
  ENTITY_BLOCK_CAP,
  ENTITY_BLOCK_HEADER,
  type SlotEntity,
  type SlotLoadOptions,
  type SlotVocabTerm,
  TRANSLATE_SLOTS,
  type TranslateSlot,
  VOCAB_BLOCK_CAP,
  VOCAB_BLOCK_HEADER,
  VOCAB_BOOK_TOP,
  loadChapterEntities,
  loadChapterSummary,
  loadChapterVocabulary,
  loadGlossaryOrEmpty,
  readGlossaryOrEmptyText,
  renderEntityBlock,
  renderVocabBlock,
  translateSlots,
  translateSlotsStrict,
} from './translation-stage/slots.js'
export {
  type GlossaryTitleTranslatorOptions,
  TITLE_RULES,
  chaptersToTitleInputs,
  createGlossaryTitleTranslator,
  titleOf,
} from './translation-stage/title.js'
export {
  type ChapterBodyTranslatorOptions,
  createChapterBodyTranslator,
} from './translation-stage/tool.js'
