import { relative, resolve } from 'node:path'
import {
  Runner,
  importPipelineModule,
  isPipeline,
  isProcess,
  loadGlobalContext,
  readMtConfig,
} from '@mt/core'
import type { Pipeline, Process } from '@mt/core'
import {
  createError,
  defineEventHandler,
  getMethod,
  setResponseHeader,
  setResponseStatus,
} from 'h3'
import { sendJsonError } from '../../utils/declared-pipeline.js'
import { serveRootOf } from '../../utils/sync-root.js'

/**
 * `POST /api/install` — run `mt.json -> scripts.install` exactly like `mt install`.
 *
 * Only one install runs at a time per process; a second concurrent request is a 409 rather
 * than a second pipeline racing the same `.mt` state.
 */

let installRunning = false

export default defineEventHandler(async (event) => {
  if (getMethod(event) !== 'POST') {
    setResponseHeader(event, 'Allow', 'POST')
    throw createError({ statusCode: 405, statusMessage: 'Method not allowed' })
  }

  const root = serveRootOf(event)

  let config: Awaited<ReturnType<typeof readMtConfig>>
  try {
    config = await readMtConfig(root)
  } catch (error) {
    return sendJsonError(event, error)
  }
  const script = config.scripts?.install
  if (typeof script !== 'string' || script.trim() === '') {
    setResponseStatus(event, 400)
    return { error: 'no scripts.install defined in mt.json' }
  }

  if (installRunning) {
    setResponseStatus(event, 409)
    return { error: 'install already running' }
  }
  installRunning = true

  try {
    const ctx = await loadGlobalContext(root)
    const pipelineFile = relative(root, resolve(root, script))
    const mod = await importPipelineModule(resolve(root, script))
    const runnable = (mod.default ?? mod.pipeline) as Pipeline | Process | undefined
    if (!runnable || !(isPipeline(runnable) || isProcess(runnable))) {
      throw new Error(
        `Invalid install script '${script}'. Expected default export from definePipeline() or defineProcess().`,
      )
    }

    if (isProcess(runnable)) {
      await runnable.run(ctx, { pipelineFile })
    } else {
      await new Runner(runnable, ctx, { pipelineFile }).start()
    }

    return { ok: true, script, message: 'Install script completed' }
  } catch (error) {
    return sendJsonError(event, error)
  } finally {
    installRunning = false
  }
})
