import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunStateData } from '@mt/core'
import { Store } from '@mt/core'
import type { RunInfo } from './types.js'
import { assertSafeRunId } from './util.js'

/** List the runs stored under `.mt/runs`. */
export async function listRuns(
  _args: Record<string, unknown>,
  projectRoot: string,
): Promise<RunInfo[]> {
  const runsRoot = new Store(join(projectRoot, '.mt')).resolve('runs')

  let entries: Dirent[]
  try {
    entries = await readdir(runsRoot, { withFileTypes: true })
  } catch {
    // No .mt/runs yet — an empty list, not an error.
    return []
  }

  const runs: RunInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const runStore = new Store(join(runsRoot, entry.name))
    try {
      const state = await runStore.readJson<Partial<RunStateData>>('state.json')
      runs.push({
        runId: state.runId ?? entry.name,
        status: state.state ?? 'unknown',
        startedAt: state.startedAt,
        updatedAt: state.updatedAt,
        pipelineId: state.pipelineId,
      })
    } catch {
      // A run directory without a readable state.json is not a run — skip it.
    }
  }
  return runs
}

/** Return the full state (checkpoint tree + metadata) of a single run. */
export async function inspectRun(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<RunStateData> {
  const runId = args.runId
  if (typeof runId !== 'string' || runId.trim() === '') {
    throw new Error("Invalid arguments for 'runs.inspect': 'runId' must be a non-empty string")
  }
  assertSafeRunId(runId)

  const runStore = new Store(join(projectRoot, '.mt', 'runs', runId))
  if (!(await runStore.exists('state.json'))) {
    throw new Error(`Run not found: ${runId}`)
  }
  return runStore.readJson<RunStateData>('state.json')
}
