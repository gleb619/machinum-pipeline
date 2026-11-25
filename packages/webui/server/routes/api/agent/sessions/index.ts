import { createError, defineEventHandler, readBody } from 'h3'
import {
  type AgentMode,
  assertAgentWebEnabled,
  createAgentSession,
} from '../../../../utils/agent-sessions.js'
import { serveRootOf } from '../../../../utils/sync-root.js'

interface CreateSessionBody {
  cwd?: string
  mode?: AgentMode
  model?: string
  vaultName?: string
}

/** `POST /api/agent/sessions` — start one agent session (T394). */
export default defineEventHandler(async (event) => {
  assertAgentWebEnabled()
  if (event.method !== 'POST') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }
  const body = (await readBody<CreateSessionBody>(event)) ?? {}
  if (body.mode !== undefined && body.mode !== 'assist' && body.mode !== 'book') {
    throw createError({ statusCode: 400, statusMessage: "mode must be 'assist' or 'book'" })
  }
  for (const field of ['cwd', 'model', 'vaultName'] as const) {
    const value = body[field]
    if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
      throw createError({ statusCode: 400, statusMessage: `${field} must be a non-empty string` })
    }
  }
  return createAgentSession({
    cwd: body.cwd ?? serveRootOf(event),
    ...(body.mode === undefined ? {} : { mode: body.mode }),
    ...(body.model === undefined ? {} : { model: body.model }),
    ...(body.vaultName === undefined ? {} : { vaultName: body.vaultName }),
  })
})
