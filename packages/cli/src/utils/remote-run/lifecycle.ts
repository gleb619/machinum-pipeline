import { type ResolvedRemoteConfig, resolveRemoteConfig } from '../remote-client.js'
import { pullArtifacts } from './artifacts.js'
import { installPauseHandler, waitForTerminal } from './events.js'
import { endpoint, requestJson } from './http.js'
import type { RemoteRunFlags, RemoteRunLogger, RemoteRunOutcome } from './types.js'

export async function resolveRemote(
  projectRoot: string,
  flags: RemoteRunFlags,
): Promise<ResolvedRemoteConfig> {
  return resolveRemoteConfig(projectRoot, {
    url: flags.url,
    tokenRef: flags.tokenRef,
  })
}

export async function startRun(
  config: ResolvedRemoteConfig,
  pipeline: string,
  pipelineName: string | undefined,
): Promise<string> {
  const started = await requestJson<{ runId?: unknown }>(
    endpoint(config.url, '/api/runs/start'),
    config.token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: config.projectId,
        pipeline,
        ...(pipelineName === undefined ? {} : { pipelineName }),
      }),
    },
  )
  if (typeof started.runId !== 'string' || started.runId === '') {
    throw new Error('Remote start response did not include a runId')
  }
  return started.runId
}

export async function startOnWorker(
  config: ResolvedRemoteConfig,
  pipeline: string,
  pipelineName: string | undefined,
  worker: string | undefined,
  tags: string[] | undefined,
): Promise<string> {
  const started = await requestJson<{ runId?: unknown }>(
    endpoint(config.url, '/api/runs/start'),
    config.token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pipeline,
        ...(pipelineName === undefined ? {} : { pipelineName }),
        ...(worker === undefined ? {} : { worker }),
        ...(tags === undefined ? {} : { tags }),
      }),
    },
  )
  if (typeof started.runId !== 'string' || started.runId === '') {
    throw new Error('Worker start response did not include a runId')
  }
  return started.runId
}

export async function watchRemoteRun(
  config: ResolvedRemoteConfig,
  projectRoot: string,
  runId: string,
  logger: RemoteRunLogger,
  initialEventId: number,
  artifactIntervalMs: number,
  reconnectDelayMs: number,
  ignoreInitialPause: boolean,
): Promise<RemoteRunOutcome> {
  logger.setRunId(runId)

  let pullChain: Promise<void> = Promise.resolve()
  const pull = async (final: boolean): Promise<void> => {
    const next = pullChain.then(() => pullArtifacts(config, projectRoot, runId, logger, final))
    pullChain = next.catch(() => undefined)
    await next
  }
  const removePauseHandler = installPauseHandler(config, runId, logger, () => pull(true))

  let stopped = false
  const timer = setInterval(() => {
    if (!stopped) void pull(false)
  }, artifactIntervalMs)
  try {
    const terminal = await waitForTerminal(
      config,
      runId,
      logger,
      initialEventId,
      reconnectDelayMs,
      ignoreInitialPause,
    )
    await pull(true)
    return {
      runId,
      state: terminal,
      exitCode: terminal === 'failed' ? 1 : 0,
    }
  } finally {
    stopped = true
    clearInterval(timer)
    await pullChain.catch(() => undefined)
    removePauseHandler()
  }
}
