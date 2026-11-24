/**
 * Glossary extraction: heuristic candidate scan, NER seeding, glossary assembly/merge,
 * relations and the `glossary-extractor` tool.
 *
 * Implementation lives in `./glossary-extractor/`; this module keeps the historical import
 * path and export surface.
 */
export type { GlossaryChapter } from './term-tagger.js'
export type {
  GlossaryCandidate,
  GlossaryExtractOptions,
} from './glossary-extractor/candidates.js'
export {
  extractCandidates,
  guessType,
  seedCandidates,
  slugify,
} from './glossary-extractor/candidates.js'
export {
  applyRelations,
  buildGlossary,
  chapterNumberOf,
  coOccurrenceRelations,
  mergeExtractedEntries,
  mergeReportedTerms,
  parseGlossary,
  readGlossaryFile,
  recountGlossary,
  serializeGlossary,
  sortGlossary,
  uniqueId,
  type GlossaryRelations,
} from './glossary-extractor/glossary.js'
export {
  createGlossaryExtractor,
  glossaryExtractor,
  type GlossaryEnrichOptions,
  type GlossaryExtractorToolOptions,
  type GlossaryRelationsOptions,
} from './glossary-extractor/tool.js'
