import { relative, resolve } from 'node:path'
import { DEFAULT_MT_CONFIG, readMtConfig } from '../config.js'
import { registerConfiguredFilters } from '../configured-filters.js'
import { isProcess } from '../process.js'
import { loadRunnable } from '../runnable-loader.js'
import type { LoadRunnableOptions } from '../runnable-loader.js'
import { duplicatePipelineIdWarnings } from './duplicates.js'
import { declaredLlm, effectiveDefaults, settingsOf } from './settings.js'
import { explainPipeline } from './steps.js'
import type { ExplainedRunnable, PipelineExplanation } from './types.js'

/** Build the explanation model for one pipeline file. */
export async function buildExplanation(
  pipelineFile: string,
  pipelineName: string | undefined,
  projectRoot: string,
  options?: LoadRunnableOptions,
): Promise<PipelineExplanation> {
  // Project-scoped mt.json filters resolve at definition time inside the pipeline module.
  await registerConfiguredFilters(projectRoot)
  const runnable = await loadRunnable(resolve(projectRoot, pipelineFile), pipelineName, options)
  const config = await readMtConfig(projectRoot)
  const settings = settingsOf(config)
  const defaults = effectiveDefaults(config)
  const warnings: string[] = []

  const explained: ExplainedRunnable = isProcess(runnable)
    ? {
        kind: 'process',
        id: runnable.id,
        pipelineCount: runnable.pipelines.length,
        mode: runnable.mode,
        pipelines: runnable.pipelines.map((pipeline) =>
          explainPipeline(pipeline, settings, defaults, warnings),
        ),
      }
    : {
        kind: 'pipeline',
        id: runnable.id,
        pipelineCount: 1,
        pipelines: [explainPipeline(runnable, settings, defaults, warnings)],
      }

  warnings.push(...duplicatePipelineIdWarnings(runnable))

  return {
    schemaVersion: 1,
    command: 'mt explain',
    file: relative(projectRoot, resolve(projectRoot, pipelineFile)),
    project: {
      name: config.project?.name ?? DEFAULT_MT_CONFIG.project.name,
      root: projectRoot,
    },
    llm: declaredLlm(settings),
    defaults,
    defaultsNote:
      'Lowest-priority fallbacks only: definePipeline() always supplies its own retry/onError, and step overrides win. Use each step policy for the effective value.',
    runnable: explained,
    runtime: {
      note: 'Explain only: no run id, state, logs, artifacts or cache entries are created.',
      runDir: '.mt/runs/<runId>/',
      cacheDir: '.mt/cache/<hash>.json',
      files: {
        'state.json': 'run state, checkpoint tree and source cursors (resume source of truth)',
        'context.json': 'frozen run context',
        'events.jsonl':
          'append-only run events; one JSON line per event: { type, ts, runId, stepId?, error? }',
        'run.log':
          'CLI lifecycle lines written by the DuplexLogger; a process child run may have none (step logs still exist)',
        'logs/<stepId>.log':
          'engine, tool, source and target logs per step; every character outside [A-Za-z0-9._-] in the step id becomes "_"',
        'dead-letter.jsonl': 'failed exchanges; only when onError = dead-letter',
        'artifacts/': 'tool/target intermediate outputs',
      },
      eventOrder: [
        'run-level events: state.json + context.json write → events.jsonl append → in-process listeners',
        'step-done: events.jsonl append → in-process listeners; the checkpoint persist is scheduled/coalesced',
      ],
      states: ['pending', 'running', 'paused', 'resumed', 'done', 'failed'],
      stateMachineNote:
        '`checkpoint` is a valid transition target but the current Runner never enters it.',
      eventTypes: ['started', 'step-done', 'paused', 'resumed', 'done', 'failed'],
      hooks: {
        start: config.scripts?.start,
        end: config.scripts?.end,
        error: config.scripts?.error,
        stop: config.scripts?.stop,
        exit: config.scripts?.exit,
      },
    },
    warnings,
  }
}
