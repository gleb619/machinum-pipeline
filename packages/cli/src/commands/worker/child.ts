import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createConsoleLogger } from '@mt/core'
import type { Logger } from '@mt/core'
import type { RemoteRunLogger } from '../../utils/remote-run.js'
import type { ChildHandle, WorkerChildSpec, WorkerRunOptions, WorkerSpawnContext } from './types.js'

export function defaultSpawn(context: WorkerSpawnContext): ChildHandle {
  const child = spawn(context.spec.command, context.spec.args, {
    cwd: context.spec.cwd,
    env: context.spec.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return child as unknown as ChildHandle
}

export function childSpec(
  options: WorkerRunOptions,
  mirrorRoot: string,
  mode: 'run' | 'resume',
  runId: string,
  pipeline: string | undefined,
): WorkerChildSpec {
  // Same argv rule as `serve.ts detachServe`: a compiled Bun binary is argv[1] === /$bunfs/*;
  // otherwise process.argv[1] is the CLI script to re-enter.
  const compiled = process.argv[1]?.startsWith('/$bunfs') === true
  const entry = compiled ? [] : [process.argv[1] as string]
  const command = process.execPath
  const runArgs =
    mode === 'run'
      ? ['run', pipeline ?? '', '--run-id', runId, '--report-to', options.mainUrl]
      : ['resume', runId, '--report-to', options.mainUrl]
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (options.token !== undefined) env.MT_WORKER_MAIN_TOKEN = options.token
  return { command, args: [...entry, ...runArgs], cwd: mirrorRoot, env }
}

export function logStream(
  stream: NodeJS.ReadableStream | null,
  logger: RemoteRunLogger,
  prefix: string,
): void {
  if (stream === null) return
  const lines = createInterface({ input: stream })
  lines.on('line', (line) => logger.info(`${prefix} ${line}`))
}

export function workerLogger(): RemoteRunLogger {
  const logger: Logger = createConsoleLogger()
  return {
    setRunId: () => undefined,
    info: (message, meta) => logger.info(message, meta),
    warn: (message, meta) => logger.warn(message, meta),
    error: (message, meta) => logger.error(message, meta),
    debug: (message, meta) => logger.debug(message, meta),
    flush: async () => undefined,
  }
}
