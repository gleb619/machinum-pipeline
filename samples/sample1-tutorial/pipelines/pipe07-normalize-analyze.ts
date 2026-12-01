import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  type Source,
  type Target,
  definePipeline,
  defineSource,
  defineTarget,
  defineWaypoint,
  getVariable,
  itemOf,
  log,
} from '@mt/core'
import {
  analyzeOutputs,
  chapterRecordMapper,
  createGlossaryExtractor,
  createLlmSummaryWithFallback,
  createLlmTypoFix,
  heuristicSummaryTool,
  lineTextToMarkdown,
  markdownFormatter,
  mdOutputEmitter,
  readGlossaryFile,
  termTagger,
  textNormalizer,
  typoFinder,
  unwrapMarkdownText,
} from '@mt/tools'
import '@mt/waypoint'
import { pickFor } from '../lib/llm.js'

/**
 * PIPE 07 — normalize raw chapters, then analyze the clean corpus.
 *
 * Stage A (normalize) turns messy JSONL `{ key, value }` records into clean markdown chapters:
 * curly quotes, ellipses, zero-width characters and stray spacing fall away; every paragraph
 * line stays one line (`chapterRecordMapper → textNormalizer → lineTextToMarkdown →
 * markdownFormatter → unwrapMarkdownText`). The LLM typo fix is off by default
 * (`MT_LLM_TYPO_FIX=1` enables it).
 *
 * Stage B (analyze) reads `chapters/en` and writes, in one batch so the glossary is
 * cross-chapter:
 *   chapters/schema/chapterN.summary.md   heuristic per-chapter summary
 *   chapters/glossary.json                editable terms (type, count, first chapter, ru)
 *   chapters/glossary.graph.json          co-occurrence relations
 *   chapters/en-tagged/chapterN.md        EN text with `<term id="...">` wrappers
 *
 * The tagged copy is the handoff to pipe08 (translation): the tags tell the translator which
 * glossary entry each line uses, without changing the text.
 *
 * `waypointLogPipeline` re-runs the exact same normalize chain, but both endpoints are
 * `defineWaypoint` wrappers with lifecycle hooks that write `chapters/waypoint-log.jsonl`.
 */
/**
 * The run's project root, not this file's directory: `mt run` takes the project root from its cwd
 * and resolves every relative URI of this pipe (`jsonl://./input/input.jsonl`, `@en`,
 * `@chapters`) against it, so the two plain paths below have to use the same base or a run from
 * another root would mix its own outputs with the sample's.
 */
const CHAPTERS = join(process.cwd(), 'chapters')
const GLOSSARY_PATH = join(CHAPTERS, 'glossary.json')

const llm = pickFor('normalize')

/** The normalize chain with injectable endpoints (the waypoint-log demo wraps them). */
export function buildNormalizeFlow(
  source: Source<unknown> | string,
  target: Target<unknown> | string,
  id = 'pipe07-normalize',
) {
  return definePipeline({ id })
    .from(source)
    .use(chapterRecordMapper)
    .use(textNormalizer)
    .use(createLlmTypoFix({ call: llm.schemaCall, enabled: process.env.MT_LLM_TYPO_FIX === '1' }))
    .use(lineTextToMarkdown)
    .use(typoFinder)
    .tap(async (env) => {
      const warnings = getVariable<unknown[]>(env, 'warnings')
      log.info('normalize', { chapter: env.meta.chapterNum, typoHints: warnings?.length ?? 0 })
    })
    .use(markdownFormatter)
    .use(unwrapMarkdownText)
    .use(
      mdOutputEmitter({ name: 'normalized', filename: (meta) => `chapter${meta.chapterNum}.md` }),
    )
    .to(target)
}

export const normalizePipeline = buildNormalizeFlow('jsonl://./input/input.jsonl', '@en')

// One package = the whole book: the analysis tools need every chapter at once (cross-chapter
// counts and relations). The child receives the package as its input and owns the target.
const analyzeChild = definePipeline({ id: 'pipe07-analyze-child' })
  .use(heuristicSummaryTool)
  .use(
    createLlmSummaryWithFallback({
      call: llm.schemaCall,
      enabled: process.env.MT_LLM_SUMMARY === '1',
    }),
  )
  .use(
    createGlossaryExtractor({
      load: () => readGlossaryFile(GLOSSARY_PATH),
      relations: { enabled: true, maxTerms: 4 },
    }),
  )
  .use(termTagger)
  .use(analyzeOutputs)
  .to('@chapters')

export const analyzePipeline = definePipeline({ id: 'pipe07-analyze' })
  .from('@en')
  .subflow('batch://?size=100000', analyzeChild)

/** Both stages of the lesson, in order. */
export default definePipeline({ id: 'pipe07-normalize-analyze' })
  .subflow(normalizePipeline)
  .subflow(analyzePipeline)

// --- defineWaypoint lifecycle demo ---------------------------------------------------------

const LOG_PATH = join(CHAPTERS, 'waypoint-log.jsonl')
const events: string[] = []

function record(event: string, detail?: Record<string, unknown>): void {
  events.push(JSON.stringify({ ts: new Date().toISOString(), event, ...detail }))
}

/** Atomic write (temp + rename) of the audit log when the target closes. */
async function flushLog(): Promise<void> {
  await mkdir(dirname(LOG_PATH), { recursive: true })
  const tmp = `${LOG_PATH}.tmp`
  await writeFile(tmp, `${events.join('\n')}\n`, 'utf-8')
  await rename(tmp, LOG_PATH)
}

let skipped = 0

const loggedSource = defineWaypoint(defineSource<unknown>('jsonl://./input/input.jsonl'), {
  onStart: () => record('source:start'),
  filter: (env) => {
    const item = itemOf(env) as { key?: string; value?: string }
    if ((item.value ?? '').trim() === '') {
      skipped += 1
      record('source:skip', { key: item.key })
      return false
    }
    return true
  },
  onItem: (env) => record('source:item', { key: (itemOf(env) as { key?: string }).key }),
})

const loggedTarget = defineWaypoint(defineTarget<unknown>('md://./chapters/en'), {
  onOpen: () => record('target:open'),
  onWrite: (env) =>
    record('target:write', { chapter: (env.meta as { chapterNum?: number }).chapterNum }),
  onClose: () => {
    record('target:close', { skipped })
    return flushLog()
  },
})

export const waypointLogPipeline = buildNormalizeFlow(
  loggedSource,
  loggedTarget,
  'pipe07-waypoint-log',
)

export { LOG_PATH }
