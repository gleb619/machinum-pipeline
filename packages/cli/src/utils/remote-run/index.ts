import { resolve } from 'node:path'
import type { Pipeline, Process } from '@mt/core'
import { assertRemoteCompatible, syncProjectPush } from '../remote-client.js'
import { localEventOffset, pullArtifacts } from './artifacts.js'
import { readRemoteState, stateTerminal, waitForTerminal } from './events.js'
import { endpoint, requestJson } from './http.js'
import { assertCapabilities, assertShippableInputs, relativePipeline } from './inputs.js'
import { resolveRemote, startOnWorker, startRun, watchRemoteRun } from './lifecycle.js'
import {
  DEFAULT_ARTIFACT_INTERVAL_MS,
  DEFAULT_RECONNECT_DELAY_MS,
  type RemoteResumeOptions,
  type RemoteRunOptions,
  type RemoteRunOutcome,
  type RemoteWorkerRunOptions,
} from './types.js'

/** `mt run <pipeline> --remote`: push, start, stream, pull. */
export async function runRemotePipeline(options: RemoteRunOptions): Promise<RemoteRunOutcome> {
  const { logger } = options
  const config = await resolveRemote(options.projectRoot, options.remote)
  const health = await assertRemoteCompatible(
    config.url,
    config.token,
    options.remote.allowVersionMismatch === true,
  )

  const runnable = await loadLocalRunnable(
    options.projectRoot,
    options.pipelineFile,
    options.pipelineName,
  )
  assertCapabilities(runnable, health)
  await assertShippableInputs(options.projectRoot, options.pipelineFile)

  logger.info('Remote run push start', {
    projectId: config.projectId,
    url: config.url,
  })
  await syncProjectPush({
    root: options.projectRoot,
    url: config.url,
    token: config.token,
    projectId: config.projectId,
    include: config.include,
    exclude: config.exclude,
    maxFileBytes: config.maxFileBytes,
    allowVersionMismatch: options.remote.allowVersionMismatch === true,
  })

  const pipeline = relativePipeline(options.projectRoot, options.pipelineFile)
  const runId = await startRun(config, pipeline, options.pipelineName)
  logger.info(`Remote run started: ${runId}`, { projectId: config.projectId, url: config.url })
  logger.info(`Resume: mt resume ${runId} --remote ${config.url}`)

  return watchRemoteRun(
    config,
    options.projectRoot,
    runId,
    logger,
    0,
    options.artifactIntervalMs ?? DEFAULT_ARTIFACT_INTERVAL_MS,
    options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS,
    false,
  )
}

/** `mt resume <runId> --remote`: unpause if needed, then re-attach to the stream. */
export async function resumeRemotePipeline(
  options: RemoteResumeOptions,
): Promise<RemoteRunOutcome> {
  const { logger, runId } = options
  const config = await resolveRemote(options.projectRoot, options.remote)
  await assertRemoteCompatible(
    config.url,
    config.token,
    options.remote.allowVersionMismatch === true,
  )

  const state = await readRemoteState(config.url, config.token, runId, config.projectId)
  const terminal = stateTerminal(state?.state)
  if (terminal === 'done' || terminal === 'failed') {
    await pullArtifacts(config, options.projectRoot, runId, logger, true)
    return { runId, state: terminal, exitCode: terminal === 'failed' ? 1 : 0 }
  }
  if (state?.state === 'paused') {
    await requestJson(
      endpoint(config.url, `/api/runs/${encodeURIComponent(runId)}/resume`),
      config.token,
      { method: 'POST' },
    )
  }

  logger.setRunId(runId)
  logger.info(`Resuming remote run: ${runId}`, { projectId: config.projectId, url: config.url })
  logger.info(`Resume: mt resume ${runId} --remote ${config.url}`)
  const initialEventId = await localEventOffset(options.projectRoot, runId)
  return watchRemoteRun(
    config,
    options.projectRoot,
    runId,
    logger,
    initialEventId,
    options.artifactIntervalMs ?? DEFAULT_ARTIFACT_INTERVAL_MS,
    options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS,
    true,
  )
}

/**
 * `mt run <pipeline> --on <worker>` / `--tags a,b`: the main backend owns the run
 * record, sends the `run` signal, and this client just follows the main event stream.
 */
export async function runOnWorker(options: RemoteWorkerRunOptions): Promise<RemoteRunOutcome> {
  const { logger } = options
  const config = await resolveRemote(options.projectRoot, options.remote)
  await assertRemoteCompatible(
    config.url,
    config.token,
    options.remote.allowVersionMismatch === true,
  )
  const pipeline = relativePipeline(options.projectRoot, options.pipelineFile)
  const runId = await startOnWorker(
    config,
    pipeline,
    options.pipelineName,
    options.worker,
    options.tags,
  )
  logger.setRunId(runId)
  logger.info(`Worker run started: ${runId}`, {
    url: config.url,
    ...(options.worker === undefined ? {} : { worker: options.worker }),
    ...(options.tags === undefined ? {} : { tags: options.tags }),
  })
  const terminal = await waitForTerminal(
    config,
    runId,
    logger,
    0,
    options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS,
    false,
    undefined,
  )
  return { runId, state: terminal, exitCode: terminal === 'failed' ? 1 : 0 }
}

async function loadLocalRunnable(
  projectRoot: string,
  pipelineFile: string,
  pipelineName: string | undefined,
): Promise<Pipeline | Process> {
  const { loadRunnable } = await import('../../commands/run.js')
  return loadRunnable(resolve(projectRoot, pipelineFile), pipelineName)
}
