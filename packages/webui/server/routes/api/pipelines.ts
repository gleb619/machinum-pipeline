import { discoverPipelines } from '@mt/core'
import { defineEventHandler } from 'h3'
import { serveRootOf } from '../../utils/sync-root.js'

export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  return discoverPipelines(projectRoot)
})
