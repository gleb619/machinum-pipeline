// Verification tools and linters.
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
} from '../verification/chapter-validator.js'
import type { FinderInput as FI, FinderOutput as FO } from '../verification/chapter-validator.js'
/** @deprecated use FinderInput */
export type FixerInput = FI
/** @deprecated use FinderOutput */
export type FixerOutput = FO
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
} from '../verification/line-parity-linter.js'
export {
  chapterDocLinter,
  createChapterDocLinter,
  type ChapterDocLintOptions,
} from '../verification/chapter-doc-linter.js'
export {
  lintPromptTemplate,
  lintPromptSet,
  lintTranslatePromptSet,
  type PromptIssue,
  type PromptLintOptions,
  type PromptSetLintOptions,
} from '../verification/prompt-linter.js'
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
} from '../verification/stat-proofread.js'
export {
  languagetoolCheck,
  languagetoolCheckTool,
  VAR_LT_ISSUES,
  type LanguageToolCheckOptions,
  type LanguageToolCheckerInfo,
  type LanguageToolReport,
} from '../verification/languagetool-check.js'
export { chapterPairsLinter } from '../verification/chapter-pairs-linter.js'
export * from '../verification/chapter-quality.js'
