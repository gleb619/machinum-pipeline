import { createError, defineEventHandler, getRouterParam } from 'h3'
import {
  abortAgentSession,
  assertAgentWebEnabled,
  isValidAgentSessionId,
} from '../../../../../utils/agent-sessions.js'

/** `POST /api/agent/sessions/:id/abort` — stop the current turn. */
export default defineEventHandler((event) => {
  assertAgentWebEnabled()
  if (event.method !== 'POST') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const id = getRouterParam(event, 'id')
  if (!id || !isValidAgentSessionId(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid agent session id' })
  }
  return abortAgentSession(id)
})
