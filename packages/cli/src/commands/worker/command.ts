import { annotate, useCase } from '@mt/core'
import { resolveRemoteToken } from '../../utils/remote-client.js'
import { parseWorkerArgs } from './args.js'
import { workerLogger } from './child.js'
import { runWorker } from './run.js'
import type { WorkerCommandOptions } from './types.js'

export async function workerCommand(args: string[]): Promise<void> {
  let options: WorkerCommandOptions
  try {
    options = parseWorkerArgs(args)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  if (options.mainUrl === undefined) {
    console.error(
      'Usage: mt worker --main <url> [--token-ref <ENV_OR_REF>] [--name <name>] [--tag a,b] [--max-runs N] [--allow-pipeline GLOB]',
    )
    process.exit(1)
  }
  const logger = workerLogger()
  const token = await resolveRemoteToken(options.tokenRef)
  const run = (): Promise<number> =>
    runWorker({
      mainUrl: options.mainUrl as string,
      ...(token === undefined ? {} : { token }),
      ...(options.name === undefined ? {} : { name: options.name }),
      tags: options.tags,
      maxRuns: options.maxRuns,
      allowPipelines: options.allowPipelines,
      logger,
    })

  process.once('SIGINT', () => {
    logger.warn('SIGINT received: worker exiting')
    process.exit(1)
  })

  const code = await run()
  process.exit(code)
}

annotate(
  workerCommand,
  useCase('UC032', {
    name: 'Run a pull worker',
    description: 'Register with a main mt serve, mirror its project, run routed signals.',
  }),
)
