import { createError, defineEventHandler, readBody } from 'h3'
import { projectRootFor } from '../../../utils/run-dir.js'
import { startScriptRun } from '../../../utils/script-run-registry.js'

interface RunScriptBody {
  name?: unknown
  projectId?: unknown
}

/**
 * `POST /api/scripts/run` — start `<pm> run <name>` in the served project root. The child is
 * detached from shell interpretation (`shell: false`) and its stdout/stderr feed the registry.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'POST') {
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  let body: RunScriptBody
  try {
    body = (await readBody<RunScriptBody>(event)) ?? {}
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid JSON body' })
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (name === '') {
    throw createError({ statusCode: 400, statusMessage: 'Missing script name' })
  }
  const projectId = typeof body.projectId === 'string' ? body.projectId : undefined
  const projectRoot = projectRootFor(event, projectId)

  const record = startScriptRun({ projectRoot, name })
  if (record === undefined) {
    throw createError({
      statusCode: 409,
      statusMessage: `Script '${name}' is already running`,
    })
  }

  return {
    id: record.id,
    name: record.name,
    command: record.command,
    startedAt: record.startedAt,
    status: record.status,
  }
})
