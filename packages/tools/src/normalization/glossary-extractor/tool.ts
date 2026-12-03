import {
  GLOSSARY_CHUNK_MODE,
  GLOSSARY_COOCCURRENCE,
  GLOSSARY_ENRICH_ENABLED,
  GLOSSARY_MIN_COUNT,
  GLOSSARY_RELATIONS_ENABLED,
  category,
  defineTool,
  itemArg,
  itemOf,
  setVariables,
  tool,
  variableArg,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import type { ChunkMode, ChunkModeOptions } from '../../core/chunk-processor.js'
import { resolveProcessLlm } from '../../core/llm-install.js'
import { resolveTunedBool, resolveTunedNum, resolveTunedStr } from '../../resolve-constants.js'
import { buildGlossaryGraph, serializeGlossaryGraph } from '../glossary-graph.js'
import type { GlossaryGraph } from '../glossary-graph.js'
import {
  type LlmGlossaryEntry,
  enrichTermWithLlm,
  extractGlossaryWithLlm,
  relateTermWithLlm,
} from '../glossary-llm.js'
import { type NerBackend, heuristicNerBackend } from '../ner-candidates.js'
import type { LlmAttemptMeta, SchemaDocLlmCall } from '../schema/llm.js'
import type { Glossary, GlossaryChapter } from '../term-tagger.js'
import { type GlossaryExtractOptions, extractCandidates, seedCandidates } from './candidates.js'
import {
  type GlossaryRelations,
  applyRelations,
  buildGlossary,
  chapterNumberOf,
  coOccurrenceRelations,
  mergeExtractedEntries,
  recountGlossary,
  serializeGlossary,
  sortGlossary,
} from './glossary.js'

function chunkArgs(options: ChunkModeOptions): ChunkModeOptions {
  return {
    chunkMode: options.chunkMode,
    outputReserve: options.outputReserve,
    reserve: options.reserve,
    splitUnit: options.splitUnit,
    chunkConcurrency: options.chunkConcurrency,
  }
}

/** Relation enrichment through the NameRelations prompt (needs an LLM backend). */
export interface GlossaryRelationsOptions {
  /** Analyse the relations of the terms without references. Default: `false`. */
  enabled?: boolean
  /** Max terms analysed. Default: 8. */
  maxTerms?: number
}

/** Term enrichment through the GlossaryEnrich prompt (needs an LLM backend). */
export interface GlossaryEnrichOptions {
  /** Describe the new terms. Default: `false`. */
  enabled?: boolean
  /** Max terms described. Default: 5. */
  maxTerms?: number
}

export interface GlossaryExtractorToolOptions extends GlossaryExtractOptions, ChunkModeOptions {
  /** Loads the existing glossary (e.g. from `chapters/glossary.json`). */
  load?: () => Promise<Glossary | undefined> | Glossary | undefined
  /** LLM backend (e.g. `pickLlmTool().schemaCall`); without it the extractor stays offline. */
  call?: SchemaDocLlmCall
  model?: string
  temperature?: number
  maxTokens?: number
  /** Loop-guard budget: LLM calls per stage before the deterministic fallback. */
  maxAttempts?: number
  /** NER backend seeding the candidates. Default: the built-in heuristic one. */
  nerBackend?: NerBackend
  /** Relation enrichment through the NameRelations prompt. */
  relations?: GlossaryRelationsOptions
  /** Term enrichment through the GlossaryEnrich prompt. */
  enrich?: GlossaryEnrichOptions
  /** Add the co-occurrence relations of the corpus. Default: `true`. */
  coOccurrence?: boolean
}

/**
 * Tool: builds/updates the glossary from `env.items` (batched corpus) or `itemOf(env)`.
 * Item untouched; result in `meta.glossary` (+ `meta.glossaryJson`, `meta.glossaryGraph`,
 * `meta.glossaryGraphJson`, `meta.chapterNums`).
 *
 * With an LLM backend the corpus is analysed with the bundled `glossary.*` prompts: the
 * terms of the previous glossary are reused (their `ru` / `type` win), only the new
 * candidates are extracted, and the relations of the terms are built from the model
 * answer. Any LLM failure falls back to the heuristic glossary.
 */
export function createGlossaryExtractor(options: GlossaryExtractorToolOptions = {}) {
  return defineTool<string | string[], string | string[]>({
    name: 'glossary-extractor',
    version: '2.0.0',
    description:
      'Glossary extraction (heuristic candidates + NER seeding, LLM extraction with the ' +
      'bundled glossary prompts, reuse of the terms of the previous glossary, relation ' +
      'graph). Stores variables `glossary`, `glossaryJson` and `glossaryGraph`.',
    annotations: [
      tool('TL086', {
        name: 'glossary-extractor',
        description: 'Extracts and enriches a glossary with heuristic and LLM stages.',
        refs: [],
      }),
      category(['extractor', 'llm']),
    ],
    args: [
      itemArg({
        type: 'string',
        description: 'chapter text (a batched run carries several chapters as items)',
      }),
      variableArg({
        name: 'glossary',
        type: 'object',
        direction: 'out',
        description: 'extracted and merged book-wide glossary',
      }),
      variableArg({
        name: 'glossaryJson',
        type: 'string',
        direction: 'out',
        description: 'serialized glossary JSON',
      }),
      variableArg({
        name: 'glossaryGraph',
        type: 'object',
        direction: 'out',
        description: 'relation graph of the glossary terms',
      }),
      variableArg({
        name: 'glossaryGraphJson',
        type: 'string',
        direction: 'out',
        description: 'serialized glossary graph JSON',
      }),
      variableArg({
        name: 'chapterNums',
        type: 'array',
        direction: 'out',
        description: 'chapter numbers of the analysed items',
      }),
      variableArg({
        name: 'glossaryLlm',
        type: 'object',
        direction: 'out',
        description: 'LLM attempt metadata (only set when an LLM backend ran)',
      }),
    ],
    async invoke(
      env: Exchange<string | string[]>,
      ctx: ToolContext,
    ): Promise<Exchange<string | string[]>> {
      const chunkMode =
        options.chunkMode ?? resolveTunedStr('GLOSSARY_CHUNK_MODE', GLOSSARY_CHUNK_MODE, env, ctx)
      if (chunkMode !== 'shrink' && chunkMode !== 'chunk' && chunkMode !== 'auto') {
        throw new Error(
          `Invalid GLOSSARY_CHUNK_MODE: expected one of shrink|chunk|auto, got ${JSON.stringify(chunkMode)}`,
        )
      }
      const validChunkMode: ChunkMode = chunkMode
      const minCount =
        options.minCount ?? resolveTunedNum('GLOSSARY_MIN_COUNT', GLOSSARY_MIN_COUNT, env, ctx)
      const relationsOptions = {
        ...options.relations,
        enabled:
          options.relations?.enabled ??
          resolveTunedBool('GLOSSARY_RELATIONS_ENABLED', GLOSSARY_RELATIONS_ENABLED, env, ctx),
      }
      const enrichOptions = {
        ...options.enrich,
        enabled:
          options.enrich?.enabled ??
          resolveTunedBool('GLOSSARY_ENRICH_ENABLED', GLOSSARY_ENRICH_ENABLED, env, ctx),
      }
      const coOccurrence =
        options.coOccurrence ??
        resolveTunedBool('GLOSSARY_COOCCURRENCE', GLOSSARY_COOCCURRENCE, env, ctx)

      const inputs = (env.items ?? [itemOf(env)]).flat()
      const chapterNums = inputs.map((t, i) => chapterNumberOf(t, i + 1))
      const chapters: GlossaryChapter[] = inputs.map((text, i) => ({
        chapter: chapterNums[i] ?? i + 1,
        text,
      }))
      const existing = await options.load?.()
      // Explicit `call` wins; otherwise reuse the process-level provider installed via
      // `defineProcess().install(...)` (or picked from `MT_LLM_TOOL`). Without one the
      // extractor stays fully heuristic.
      const call = options.call ?? resolveProcessLlm()?.schemaCall

      // --- candidates: heuristic scan + NER seeding -------------------------------------
      const ignored = [...new Set([...(existing?.ignored ?? []), ...(options.ignored ?? [])])]
      const scanned =
        options.candidates ??
        extractCandidates(chapters, {
          minCount,
          ignored,
        })
      const backend = options.nerBackend ?? heuristicNerBackend
      const ner = options.ner ?? (await backend.extract(chapters))
      const pool = seedCandidates(scanned, ner)

      // --- reuse: the terms of the previous glossary are never re-extracted -------------
      const knownNames = new Set(
        (existing?.terms ?? [])
          .flatMap((t) => [t.term, ...(t.aliases ?? [])])
          .map((s) => s.trim().toLowerCase()),
      )
      const protectedIds = new Set((existing?.terms ?? []).map((t) => t.id))
      const freshNames = pool
        .filter((c) => !knownNames.has(c.term.trim().toLowerCase()))
        .filter((c) => !ignored.includes(c.term))
        .map((c) => c.term)

      // --- LLM extraction (optional) ----------------------------------------------------
      let entries: LlmGlossaryEntry[] = []
      let llmMeta: LlmAttemptMeta | undefined
      if (call) {
        const result = await extractGlossaryWithLlm(ctx, {
          call,
          model: options.model,
          temperature: options.temperature,
          maxTokens: options.maxTokens,
          maxAttempts: options.maxAttempts,
          ...chunkArgs({ ...options, chunkMode: validChunkMode }),
          chapters,
          known: (existing?.terms ?? []).map((t) => t.term),
          candidates: freshNames,
        })
        entries = result.entries
        llmMeta = result.meta
      }

      // --- merge --------------------------------------------------------------------------
      let glossary = buildGlossary(chapters, existing, {
        minCount,
        ignored,
        candidates: pool,
      })
      glossary = mergeExtractedEntries(glossary, entries, protectedIds)

      // --- relations ----------------------------------------------------------------------
      // The relations the model reported with the entries (semantic ones).
      const relations: GlossaryRelations = new Map()
      for (const term of glossary.terms) {
        if (term.references && term.references.length > 0) {
          relations.set(term.term, [...term.references])
        }
      }

      // The relations of the terms the model did not relate yet (NameRelations prompt).
      if (call && relationsOptions.enabled) {
        const maxTerms = relationsOptions.maxTerms ?? 8
        const pending = glossary.terms.filter((t) => !relations.has(t.term)).slice(0, maxTerms)
        for (const term of pending) {
          const result = await relateTermWithLlm(ctx, {
            call,
            model: options.model,
            temperature: options.temperature,
            maxTokens: options.maxTokens,
            maxAttempts: options.maxAttempts,
            term: term.term,
            description: term.description,
            similarNames: glossary.terms
              .filter((t) => t.id !== term.id)
              .slice(0, 20)
              .map((t) => t.term),
          })
          const current = relations.get(term.term) ?? []
          relations.set(term.term, [
            ...current,
            ...result.relations.flatMap((relation) => relation.relatedNames),
          ])
        }
      }

      // The terms that share a sentence of the corpus (heuristic relations).
      const coOccurrences: GlossaryRelations = new Map()
      if (coOccurrence) {
        for (const [name, neighbours] of coOccurrenceRelations(chapters, glossary)) {
          coOccurrences.set(name, neighbours)
          relations.set(name, [...(relations.get(name) ?? []), ...neighbours])
        }
      }
      glossary = applyRelations(glossary, relations)

      // --- enrichment ---------------------------------------------------------------------
      if (call && enrichOptions.enabled) {
        const maxTerms = enrichOptions.maxTerms ?? 5
        const pending = glossary.terms
          .filter((t) => !protectedIds.has(t.id) && !t.description)
          .slice(0, maxTerms)
        for (const term of pending) {
          const result = await enrichTermWithLlm(ctx, {
            call,
            model: options.model,
            temperature: options.temperature,
            maxTokens: options.maxTokens,
            maxAttempts: options.maxAttempts,
            ...chunkArgs({ ...options, chunkMode: validChunkMode }),
            term: term.term,
            chapters,
          })
          if (result.description !== '') term.description = result.description
        }
      }

      // --- finalise ------------------------------------------------------------------------
      glossary = recountGlossary(glossary, chapters)
      glossary = sortGlossary(glossary)
      const graph: GlossaryGraph = buildGlossaryGraph(glossary, coOccurrences)
      return setVariables(env, {
        glossary,
        glossaryJson: serializeGlossary(glossary),
        glossaryGraph: graph,
        glossaryGraphJson: serializeGlossaryGraph(graph),
        chapterNums,
        ...(llmMeta ? { glossaryLlm: llmMeta } : {}),
      })
    },
  })
}

export const glossaryExtractor = createGlossaryExtractor()
