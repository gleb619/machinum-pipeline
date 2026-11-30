import { definePipeline } from '@mt/core'
import { buildSearchIndex, extractSearchDoc } from '@mt/tools'
import '@mt/waypoint'

/**
 * Full rebuild of the offline search index from a JSONL artifact.
 *
 * `jsonl://` yields one envelope per line, `extract-search-doc` normalises each into
 * `{ id, title, text, mtime, source }`, and the batch child hands every package (two documents
 * here) to `build-search-index`, which accumulates the documents, rebuilds the term/trigram
 * index and atomically rewrites `.mt/index/search.json`. The last batch leaves the complete
 * index behind, so this pipeline is the `POST /api/search/rebuild` target.
 */
const indexBatch = definePipeline({ id: 'search-index-batch' }).use(buildSearchIndex)

export default definePipeline({ id: 'search-index' })
  .from('jsonl://./data/chapters.jsonl')
  .use(extractSearchDoc)
  .subflow('batch://?size=2', indexBatch)
