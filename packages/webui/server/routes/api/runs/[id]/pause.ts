import type { RunState } from '@mt/core'
import { createError, defineEventHandler, getRouterParam, setResponseStatus } from 'h3'
import { getRunner } from '../../../../utils/runner-registry.js'

/** States the run state machine can still leave for `paused`; any other state is a no-op. */
// constants-allow: single-use set mirrors the `paused` transition table for this route
const PAUSABLE_STATES: ReadonlySet<RunState> = new Set(['running', 'checkpoint'])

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

  // A pause from a terminal or already-paused state changes nothing: report the current
  // state as 409 so the client never mistakes a no-op for a real transition.
  const state = runner.getState()
  if (!PAUSABLE_STATES.has(state)) {
    setResponseStatus(event, 409)
    return { runId: id, state, error: `Run cannot be paused from state: ${state}` }
  }

  try {
    await runner.pause()
    return { runId: id, state: 'paused' }
  } catch (err) {
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to pause run: ${err instanceof Error ? err.message : 'Unknown'}`,
    })
  }
})
