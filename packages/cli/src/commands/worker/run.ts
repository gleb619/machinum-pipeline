import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { MT_VERSION, matchesAnyGlob } from '@mt/core'
import type { RemoteRunLogger } from '../../utils/remote-run.js'
import {
  type WorkerRegistrationBody,
  getMainRunState,
  heartbeatWorkerWithMain,
  postRunEvents,
  pullWorkerProject,
  registerWorkerWithMain,
  workerMirrorPath,
} from '../../utils/worker-client.js'
import { childSpec, defaultSpawn, logStream, workerLogger } from './child.js'
import { consumeSignalStream, longPollSignals } from './signals.js'
import {
  type ActiveRun,
  type ChildHandle,
  DEFAULT_ALLOW_PIPELINES,
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_RUNS,
  DEFAULT_PROJECT_POLL_MS,
  DEFAULT_RECONNECT_MS,
  MAX_RECONNECT_MS,
  type WorkerRunOptions,
  type WorkerSignal,
} from './types.js'

/**
 * `mt worker`: register with the main backend, mirror its project, hold the signal
 * channel, and spawn one child `mt` process per `run` signal. Drain finishes active
 * runs then exits 0; a child crash is reported as failed and never kills the worker.
 */
export async function runWorker(options: WorkerRunOptions): Promise<number> {
  const logger: RemoteRunLogger = options.logger ?? workerLogger()
  const maxRuns = options.maxRuns ?? DEFAULT_MAX_RUNS
  const allowPipelines = options.allowPipelines ?? DEFAULT_ALLOW_PIPELINES
  const root = options.projectRoot ?? process.cwd()
  const mirrorRoot = workerMirrorPath(root, options.mainUrl)
  const registration: WorkerRegistrationBody = {
    name: options.name?.trim() || hostname(),
    tags: options.tags ?? [],
    mtVersion: MT_VERSION,
  }
  const record = await registerWorkerWithMain(
    { url: options.mainUrl, token: options.token },
    registration,
  )
  logger.info('Worker registered', { workerId: record.id, main: options.mainUrl })

  let lastId = 0
  let stopped = false
  let draining = false
  let resolveDone: (() => void) | undefined
  const active = new Map<string, ActiveRun>()
  const queue: WorkerSignal[] = []
  let pullChain: Promise<void> = Promise.resolve()
  let pullDirty = true
  let launching = 0

  const done = (): void => {
    if (resolveDone !== undefined) resolveDone()
  }

  const pullProject = async (): Promise<void> => {
    const next = pullChain.then(async () => {
      try {
        const result = await pullWorkerProject(
          root,
          mirrorRoot,
          { url: options.mainUrl, token: options.token },
          record.id,
        )
        if (result.transferred > 0) {
          logger.info('Worker project mirrored', {
            workerId: record.id,
            files: result.transferred,
            bytes: result.bytes,
          })
        }
        pullDirty = false
      } catch (error) {
        logger.warn('Worker project pull failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    })
    pullChain = next.catch(() => undefined)
    await next
  }

  const ensureFreshProject = async (): Promise<void> => {
    if (pullDirty) await pullProject()
  }

  const reconcileTerminal = async (runId: string): Promise<void> => {
    let localState: string | undefined
    try {
      const raw = await readFile(join(mirrorRoot, '.mt', 'runs', runId, 'state.json'), 'utf8')
      const parsed = JSON.parse(raw) as { state?: unknown }
      if (typeof parsed.state === 'string') localState = parsed.state
    } catch {
      return
    }
    if (localState !== 'done' && localState !== 'failed' && localState !== 'paused') return
    const mainState = await getMainRunState({ url: options.mainUrl, token: options.token }, runId)
    if (mainState === 'done' || mainState === 'failed' || mainState === 'paused') return
    try {
      await postRunEvents(
        { url: options.mainUrl, token: options.token },
        runId,
        `${JSON.stringify({
          type: localState,
          ts: new Date().toISOString(),
          runId,
        })}\n`,
      )
    } catch (error) {
      logger.warn('Worker failed to reconcile the run terminal state', {
        runId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const reportFailure = async (runId: string, message: string): Promise<void> => {
    const event = {
      type: 'failed',
      ts: new Date().toISOString(),
      runId,
      error: message,
    }
    try {
      await postRunEvents(
        { url: options.mainUrl, token: options.token },
        runId,
        `${JSON.stringify(event)}\n`,
      )
    } catch (error) {
      logger.warn('Worker failed to report child failure', {
        runId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const pump = (): void => {
    while (!draining && active.size + launching < maxRuns && queue.length > 0) {
      const next = queue.shift()
      if (next !== undefined) void launch(next)
    }
    if (draining && active.size === 0 && launching === 0 && queue.length === 0) {
      stopped = true
      done()
    }
  }

  const launch = async (signal: WorkerSignal): Promise<void> => {
    launching++
    try {
      const runId = typeof signal.data?.runId === 'string' ? signal.data.runId : undefined
      if (runId === undefined) {
        logger.warn('Worker dropped a run signal without a runId', { signalId: signal.id })
        return
      }
      const pipeline = typeof signal.data?.pipeline === 'string' ? signal.data.pipeline : undefined
      const mode = signal.type === 'resume' || signal.data?.resume === true ? 'resume' : 'run'

      if (mode === 'run' && pipeline === undefined) {
        await reportFailure(runId, 'Worker run signal is missing the pipeline path')
        return
      }
      if (mode === 'run' && pipeline !== undefined && !matchesAnyGlob(pipeline, allowPipelines)) {
        logger.warn('Worker refused a pipeline outside its allow list', { runId, pipeline })
        await reportFailure(
          runId,
          `Pipeline '${pipeline}' is not allowed on this worker (allow: ${allowPipelines.join(', ')})`,
        )
        return
      }

      await ensureFreshProject()
      const spec = childSpec(options, mirrorRoot, mode, runId, pipeline)
      let child: ChildHandle
      try {
        child = (options.spawnChild ?? defaultSpawn)({ runId, pipeline, mode, spec })
      } catch (error) {
        await reportFailure(runId, error instanceof Error ? error.message : String(error))
        return
      }

      const activeRun: ActiveRun = { runId, pipeline, child, cancelled: false }
      active.set(runId, activeRun)
      logger.info(`Worker started ${mode === 'run' ? 'run' : 'resume'}: ${runId}`, {
        workerId: record.id,
        ...(pipeline === undefined ? {} : { pipeline }),
      })
      logStream(child.stdout, logger, `[run:${runId}]`)
      logStream(child.stderr, logger, `[run:${runId}]`)

      child.on('error', (error) => {
        logger.error(`Worker child failed to start: ${runId}`, { error: error.message })
      })
      child.on('exit', (code, exitSignal) => {
        active.delete(runId)
        if (code !== 0) {
          const message = activeRun.cancelled
            ? 'Run cancelled by worker signal'
            : `Worker child exited with ${code ?? 'null'}${exitSignal ? ` (${exitSignal})` : ''}`
          logger.warn(`Worker child failed: ${runId}`, { code, signal: exitSignal })
          void reportFailure(runId, message)
        } else {
          logger.info(`Worker child finished: ${runId}`, { code })
          // The reporter usually posted the terminal event, but a flush race must not
          // leave the main record running forever.
          void reconcileTerminal(runId)
        }
        pump()
      })
    } finally {
      launching--
      pump()
    }
  }

  const handleSignal = (signal: WorkerSignal): void => {
    if (signal.type === 'project-changed') {
      pullDirty = true
      void pullProject()
      return
    }
    if (signal.type === 'drain') {
      if (!draining) {
        draining = true
        logger.info('Worker draining; finishing active runs', {
          workerId: record.id,
          active: active.size,
        })
        for (const queued of queue.splice(0)) {
          const runId = typeof queued.data?.runId === 'string' ? queued.data.runId : undefined
          if (runId !== undefined) {
            void reportFailure(runId, 'Run not started: worker is draining')
          }
        }
        pump()
      }
      return
    }
    if (signal.type === 'run') {
      if (draining || active.size + launching >= maxRuns) {
        queue.push(signal)
        return
      }
      void launch(signal)
      return
    }
    const runId = typeof signal.data?.runId === 'string' ? signal.data.runId : undefined
    if (runId === undefined) {
      logger.warn(`Worker ignored ${signal.type} signal without a runId`, {
        signalId: signal.id,
      })
      return
    }
    const run = active.get(runId)
    if (signal.type === 'resume') {
      if (run !== undefined) {
        logger.warn('Worker ignored resume: run is still active', { runId })
        return
      }
      if (draining || active.size + launching >= maxRuns) {
        queue.push(signal)
        return
      }
      void launch(signal)
      return
    }
    if (run === undefined) {
      logger.warn(`Worker ignored ${signal.type}: run is not active`, { runId })
      return
    }
    if (signal.type === 'pause') {
      run.child.kill('SIGINT')
    } else if (signal.type === 'cancel') {
      run.cancelled = true
      run.child.kill('SIGTERM')
    }
  }

  const abort = new AbortController()
  const forwardAbort = (): void => abort.abort()
  options.signal?.addEventListener('abort', forwardAbort, { once: true })

  const heartbeat = setInterval(() => {
    void heartbeatWorkerWithMain({ url: options.mainUrl, token: options.token }, record.id).catch(
      (error: unknown) => {
        logger.warn('Worker heartbeat failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      },
    )
  }, options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_MS)

  const poll = setInterval(() => {
    pullDirty = true
    void pullProject().catch(() => undefined)
  }, options.projectPollIntervalMs ?? DEFAULT_PROJECT_POLL_MS)

  const finished = new Promise<void>((resolvePromise) => {
    resolveDone = resolvePromise
  })

  void (async () => {
    await pullProject()
    let failures = 0
    let reconnectDelay = options.reconnectDelayMs ?? DEFAULT_RECONNECT_MS
    while (!stopped && !abort.signal.aborted) {
      try {
        if (failures >= 5) {
          const signals = await longPollSignals(options, record.id, lastId, abort.signal)
          failures = 0
          for (const signal of signals) {
            lastId = Math.max(lastId, signal.id)
            handleSignal(signal)
          }
          continue
        }
        lastId = await consumeSignalStream(
          { ...options, logger },
          record.id,
          lastId,
          abort.signal,
          (signal) => {
            // Advance before dispatch: a reconnect after a crash must not replay the
            // signal that already spawned a child.
            lastId = Math.max(lastId, signal.id)
            handleSignal(signal)
          },
        )
        failures = 0
        reconnectDelay = options.reconnectDelayMs ?? DEFAULT_RECONNECT_MS
      } catch (error) {
        if (stopped || abort.signal.aborted) break
        failures++
        logger.warn('Worker signal stream disconnected; reconnecting', {
          attempt: failures,
          error: error instanceof Error ? error.message : String(error),
        })
        await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, reconnectDelay))
        reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_MS)
      }
    }
    done()
  })()

  try {
    await finished
  } finally {
    clearInterval(heartbeat)
    clearInterval(poll)
    options.signal?.removeEventListener('abort', forwardAbort)
    abort.abort()
  }
  logger.info('Worker stopped', { workerId: record.id })
  return 0
}
