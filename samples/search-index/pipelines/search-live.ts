import { definePipeline } from '@mt/core'
import { buildSearchIndex, extractSearchDoc } from '@mt/tools'
import '@mt/waypoint'

/**
 * Live variant: subscribe to `chapReceived` run events and keep folding them into the same
 * `.mt/index/search.json`. Start it while a producing run is active (the webui's Run button or
 * another pipeline using `emit://`); the source ends after `limit` events.
 *
 * Unlike the JSONL rebuild this pipeline does not exit on its own in an idle project — that is
 * the point of a subscription. `POST /api/search/rebuild` uses `pipelines/search-index.ts`.
 */
const indexBatch = definePipeline({ id: 'search-live-batch' }).use(buildSearchIndex)

export default definePipeline({ id: 'search-live' })
  .from('events://chapReceived?limit=50')
  .use(extractSearchDoc)
  .subflow('batch://?size=10', indexBatch)
