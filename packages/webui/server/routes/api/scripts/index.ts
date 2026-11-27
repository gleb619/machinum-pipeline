import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineEventHandler, getQuery } from 'h3'
import { projectRootFor } from '../../../utils/run-dir.js'

/** One runnable `package.json` script. */
export interface ScriptSummary {
  name: string
  command: string
}

/**
 * `GET /api/scripts` — list the served project's `package.json` scripts in declaration order.
 * A missing or unparseable package.json is an empty list, never an error.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const projectId = typeof query.projectId === 'string' ? query.projectId : undefined
  const root = projectRootFor(event, projectId)

  let raw: string
  try {
    raw = await readFile(join(root, 'package.json'), 'utf-8')
  } catch {
    return { scripts: [] }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { scripts: [] }
  }
  if (!isRecord(parsed) || !isRecord(parsed.scripts)) return { scripts: [] }

  const scripts: ScriptSummary[] = []
  for (const [name, command] of Object.entries(parsed.scripts)) {
    if (typeof command === 'string') scripts.push({ name, command })
  }
  return { scripts }
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
