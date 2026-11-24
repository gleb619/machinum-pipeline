import { DEFAULT_ALLOW_PIPELINES, DEFAULT_MAX_RUNS, type WorkerCommandOptions } from './types.js'

/** Parse `mt worker --main URL --token-ref REF [--name N] [--tag a,b] ...`. */
export function parseWorkerArgs(args: readonly string[]): WorkerCommandOptions {
  const options: WorkerCommandOptions = {
    tags: [],
    maxRuns: DEFAULT_MAX_RUNS,
    allowPipelines: [...DEFAULT_ALLOW_PIPELINES],
  }
  let allowExplicit = false
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === undefined) continue
    const value = (): string => {
      const next = args[++index]
      if (next === undefined || next === '') throw new Error(`${arg} requires a value`)
      return next
    }
    if (arg === '--main' || arg.startsWith('--main=')) {
      options.mainUrl = arg.startsWith('--main=') ? arg.slice('--main='.length) : value()
    } else if (arg === '--token-ref' || arg.startsWith('--token-ref=')) {
      options.tokenRef = arg.startsWith('--token-ref=') ? arg.slice('--token-ref='.length) : value()
    } else if (arg === '--name' || arg.startsWith('--name=')) {
      options.name = arg.startsWith('--name=') ? arg.slice('--name='.length) : value()
    } else if (arg === '--tag' || arg.startsWith('--tag=')) {
      const raw = arg.startsWith('--tag=') ? arg.slice('--tag='.length) : value()
      options.tags.push(
        ...raw
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      )
    } else if (arg === '--max-runs' || arg.startsWith('--max-runs=')) {
      const raw = arg.startsWith('--max-runs=') ? arg.slice('--max-runs='.length) : value()
      const parsed = Number.parseInt(raw, 10)
      if (!Number.isFinite(parsed) || parsed < 1) throw new Error('--max-runs must be >= 1')
      options.maxRuns = parsed
    } else if (arg === '--allow-pipeline' || arg.startsWith('--allow-pipeline=')) {
      if (!allowExplicit) {
        options.allowPipelines = []
        allowExplicit = true
      }
      options.allowPipelines.push(
        arg.startsWith('--allow-pipeline=') ? arg.slice('--allow-pipeline='.length) : value(),
      )
    } else if (arg === '--help' || arg === '-h') {
      throw new Error(
        'Usage: mt worker --main <url> [--token-ref <ENV_OR_REF>] [--name <name>] [--tag a,b] [--max-runs N] [--allow-pipeline GLOB]',
      )
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown worker option: ${arg}`)
    }
  }
  return options
}
