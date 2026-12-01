import { definePipeline } from '@mt/core'
import { buildSearchIndex, extractSearchDoc } from '@mt/tools'
import '@mt/waypoint'

/**
 * PIPE 15 — build the offline search index with a pipeline.
 *
 * Two pipelines live here; `mt run` takes the default export, `--pipeline searchLive` the other:
 *
 *   mt run ./pipelines/pipe15-search-index.ts
 *   mt run ./pipelines/pipe15-search-index.ts --pipeline searchLive
 *
 * Full rebuild of the offline search index from a JSONL artifact (`input/search-chapters.jsonl`,
 * written by `pnpm run prepare-input`).
 *
 * `jsonl://` yields one envelope per line, `extract-search-doc` normalises each into
 * `{ id, title, text, mtime, source }`, and the batch child hands every package (two documents
 * here) to `build-search-index`, which accumulates the documents, rebuilds the term/trigram
 * index and atomically rewrites `.mt/index/search.json`. The last batch leaves the complete
 * index behind, so this pipeline is the `POST /api/search/rebuild` target (declare the path
 * `pipelines/pipe15-search-index.ts` in that request; the default is `pipelines/search-index.ts`).
 */
const indexBatch = definePipeline({ id: 'search-index-batch' }).use(buildSearchIndex)

export default definePipeline({ id: 'search-index' })
  .from('jsonl://./input/search-chapters.jsonl')
  .use(extractSearchDoc)
  .subflow('batch://?size=2', indexBatch)

/**
 * Live variant: subscribe to `chapReceived` run events and keep folding them into the same
 * `.mt/index/search.json`. Start it while a producing run is active (the webui's Run button or
 * another pipeline using `emit://`); the source ends after `limit` events.
 *
 * Unlike the JSONL rebuild this pipeline does not exit on its own in an idle project — that is
 * the point of a subscription.
 */
const liveBatch = definePipeline({ id: 'search-live-batch' }).use(buildSearchIndex)

export const searchLive = definePipeline({ id: 'search-live' })
  .from('events://chapReceived?limit=50')
  .use(extractSearchDoc)
  .subflow('batch://?size=10', liveBatch)
