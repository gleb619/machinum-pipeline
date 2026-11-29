import { readFile } from 'node:fs/promises'
import { atomicWriteFile } from '@mt/core'
import { defineEventHandler, getMethod, readBody, setResponseHeader } from 'h3'
import { MAX_SOURCE_BYTES } from '../../../constants.js'
import {
  DeclaredPipelineError,
  resolveDeclaredPipeline,
  sendJsonError,
} from '../../../utils/declared-pipeline.js'

/** Largest accepted editor buffer. Keeps a runaway request from filling the project disk. */

interface SaveSourceBody {
  text?: unknown
}

/**
 * `GET /api/pipelines/source?declared=<declared>` → `{ declared, path, text }`
 * `PUT /api/pipelines/source?declared=<declared>` with `{ text }` → the same shape.
 *
 * Reads or atomically replaces one declared pipeline file: no module import, no execution, no
 * new run directory. The write path comes from `resolveDeclaredPipeline`, so only paths listed
 * in `mt.json` are reachable.
 */
export default defineEventHandler(async (event) => {
  try {
    // The editor must always see current bytes, including immediately after a Save + reload.
    setResponseHeader(event, 'Cache-Control', 'no-store')
    const method = getMethod(event)
    const pipeline = await resolveDeclaredPipeline(event)

    if (method === 'GET' || method === 'HEAD') {
      const text = await readFile(pipeline.path, 'utf8')
      return { declared: pipeline.declared, path: pipeline.path, text }
    }

    if (method !== 'PUT') {
      throw new DeclaredPipelineError(405, `Method not allowed: ${method}`)
    }

    let body: SaveSourceBody | null
    try {
      body = await readBody<SaveSourceBody | null>(event)
    } catch {
      throw new DeclaredPipelineError(400, 'Invalid JSON body')
    }
    if (typeof body?.text !== 'string') {
      throw new DeclaredPipelineError(400, 'text is required')
    }
    if (Buffer.byteLength(body.text, 'utf8') > MAX_SOURCE_BYTES) {
      throw new DeclaredPipelineError(413, `Source exceeds ${MAX_SOURCE_BYTES} bytes`)
    }

    await atomicWriteFile(pipeline.path, body.text)
    return { declared: pipeline.declared, path: pipeline.path, text: body.text }
  } catch (error) {
    return sendJsonError(event, error)
  }
})
