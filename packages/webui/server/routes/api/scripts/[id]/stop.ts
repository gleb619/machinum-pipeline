import { createError, defineEventHandler, getRouterParam } from 'h3'
import { scriptRunSnapshot, stopScriptRun } from '../../../../utils/script-run-registry.js'

/**
 * `POST /api/scripts/:id/stop` — SIGTERM the script's child (SIGKILL after the grace period)
 * and mark the run `stopped`.
 */
export default defineEventHandler((event) => {
  if (event.method !== 'POST') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing script run id' })
  }

  if (!stopScriptRun(id)) {
    throw createError({ statusCode: 404, statusMessage: 'Script run not found' })
  }
  return scriptRunSnapshot(id)
})
