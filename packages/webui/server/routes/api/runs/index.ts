import { readFile, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { RunStateData } from '@mt/core'
import { defineEventHandler } from 'h3'
import { serveRootOf } from '../../../utils/sync-root.js'

interface RunInfo {
  id: string
  state: string
  started?: string
  /** Run family (CRC-32 of the pipeline source); reruns of one pipeline share it. */
  family?: string
  /** Friendly pipe label for the row (file basename, else export name, else pipeline id). */
  pipelineName?: string
  /** Declared pipeline file, used as the row tooltip when the run recorded one. */
  pipelineFile?: string
}

/**
 * The run list labels a run by its pipe. `pipelineFile` is the declared relative path the run was
 * started from (e.g. `pipelines/pipe01-beginning.ts`), so its basename is the friendliest label;
 * older runs may only carry the export name or a pipeline id.
 */
function pipelineLabel(state: RunStateData): string | undefined {
  if (typeof state.pipelineFile === 'string' && state.pipelineFile !== '') {
    return basename(state.pipelineFile)
  }
  if (typeof state.pipelineName === 'string' && state.pipelineName !== '') return state.pipelineName
  if (typeof state.pipelineId === 'string' && state.pipelineId !== '') return state.pipelineId
  return undefined
}

export default defineEventHandler(async (event) => {
  const runsDir = join(serveRootOf(event), '.mt', 'runs')
  try {
    const entries = await readdir(runsDir, { withFileTypes: true })
    const runs: RunInfo[] = []
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const statePath = join(runsDir, entry.name, 'state.json')
        try {
          const stateRaw = await readFile(statePath, 'utf-8')
          const state = JSON.parse(stateRaw) as RunStateData
          const pipelineName = pipelineLabel(state)
          runs.push({
            id: entry.name,
            state: state.state || 'unknown',
            started: state.startedAt,
            ...(typeof state.family === 'string' && state.family !== ''
              ? { family: state.family }
              : {}),
            ...(pipelineName === undefined ? {} : { pipelineName }),
            ...(typeof state.pipelineFile === 'string' && state.pipelineFile !== ''
              ? { pipelineFile: state.pipelineFile }
              : {}),
          })
        } catch {
          runs.push({ id: entry.name, state: 'unknown' })
        }
      }
    }
    return runs
  } catch {
    return []
  }
})
