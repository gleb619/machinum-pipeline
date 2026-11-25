import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import {
  assertAgentWebEnabled,
  isValidAgentSessionId,
  promptAgentSession,
} from '../../../../../utils/agent-sessions.js'

interface PromptBody {
  text?: string
}

/** `POST /api/agent/sessions/:id/prompt` — queue one user turn; events flow over SSE. */
export default defineEventHandler(async (event) => {
  assertAgentWebEnabled()
  if (event.method !== 'POST') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const id = getRouterParam(event, 'id')
  if (!id || !isValidAgentSessionId(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid agent session id' })
  }
  const body = await readBody<PromptBody>(event)
  const text = body?.text
  if (typeof text !== 'string' || text.trim() === '') {
    throw createError({ statusCode: 400, statusMessage: 'text must be a non-empty string' })
  }
  return promptAgentSession(id, text)
})
