import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { collectPipelines, importPipelineModule, isPipeline, isProcess } from '@mt/core'
import type { Pipeline } from '@mt/core'

export interface DiscoveredStage {
  name: string
  file: string
  pipelineId: string
}

export interface StageTestFailure {
  file: string
  error: string
}

export interface StageDiscovery {
  stages: DiscoveredStage[]
  failures: StageTestFailure[]
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Pipelines the module runs by default: a process's members, a single pipeline, or every export. */
function defaultPipelines(mod: Record<string, unknown>): readonly Pipeline[] {
  const primary = mod.default
  if (isProcess(primary)) return primary.pipelines
  if (isPipeline(primary)) return [primary]
  return collectPipelines(mod)
}

function exportNames(mod: Record<string, unknown>): Map<Pipeline, string> {
  const names = new Map<Pipeline, string>()
  for (const key of Object.keys(mod)) {
    const value = mod[key]
    if (isPipeline(value)) names.set(value, key)
  }
  return names
}

/**
 * Stages of a project: the named pipeline exports of each `mt.json` pipelines file. A module
 * with a default process contributes the process members in run order; a duplicate export
 * name (two phases both export `quality`) is listed once because LLM config is keyed by name.
 */
export async function discoverStages(
  root: string,
  pipelineFiles: readonly string[],
): Promise<StageDiscovery> {
  const stages: DiscoveredStage[] = []
  const failures: StageTestFailure[] = []
  const seen = new Set<string>()

  for (const file of pipelineFiles) {
    const absolute = resolve(root, file)
    if (!existsSync(absolute)) {
      failures.push({ file, error: 'pipeline file not found' })
      continue
    }
    let mod: Record<string, unknown>
    try {
      mod = await importPipelineModule(absolute)
    } catch (error) {
      failures.push({ file, error: messageOf(error) })
      continue
    }
    const names = exportNames(mod)
    for (const pipeline of defaultPipelines(mod)) {
      const name = names.get(pipeline) ?? pipeline.id
      if (seen.has(name)) continue
      seen.add(name)
      stages.push({ name, file, pipelineId: pipeline.id })
    }
  }

  return { stages, failures }
}

/** Stage names declared only in settings (`llm.model.<stage>` / `llm.candidates.<stage>`). */
export function configuredStages(settings: Record<string, unknown>): string[] {
  const names = new Set<string>()
  for (const key of Object.keys(settings)) {
    const stage = stageKey(key)
    if (stage !== undefined) names.add(stage)
  }
  return [...names]
}

function stageKey(key: string): string | undefined {
  for (const prefix of ['llm.model.', 'llm.candidates.']) {
    if (key.startsWith(prefix) && key.length > prefix.length) return key.slice(prefix.length)
  }
  return undefined
}
