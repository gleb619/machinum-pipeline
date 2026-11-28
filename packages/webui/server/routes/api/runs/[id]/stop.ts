import { createError, defineEventHandler, getRouterParam } from 'h3'
import { getRunner } from '../../../../utils/runner-registry.js'

/**
 * `POST /api/runs/:id/stop` — abort a live run at its last checkpoint.
 *
 * Stop never deletes `.mt/runs/<id>`: the runner is paused through the same path as
 * `pause.ts`, which persists the `paused` state and flushes pending writes, so the run can
 * be resumed from its checkpoint afterwards. 404 when the run is not live in this process
 * (finished, stopped by a restart, or unknown).
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing run id' })
  }

  const runner = getRunner(id)
  if (!runner) {
    throw createError({
      statusCode: 404,
      statusMessage: `Run not active: ${id}. The run may have finished or the backend was restarted.`,
    })
  }

  try {
    await runner.pause()
    return { runId: id, state: 'paused' }
  } catch (err) {
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to stop run: ${err instanceof Error ? err.message : 'Unknown'}`,
    })
  }
})
