import type { ExplainedPipeline, ExplainedStep, PipelineExplanation } from './explain-api'

/** One flattened row: a pipeline header or one step, indented by nesting depth. */
export interface ExplainRow {
  kind: 'pipeline' | 'step'
  key: string
  depth: number
  /** `<parent>/<pipeline>` for a nested pipeline; the pipeline id at the top level. */
  path: string
  /** Pipeline that owns the row: the step's pipeline, or the pipeline itself for a header. */
  pipeline: ExplainedPipeline
  step?: ExplainedStep
}

/**
 * Flatten `step.nested` into rows so a subflow/fork/batch shows the child pipeline's own steps
 * inline (a ladder nests three levels deep). A shared pipeline instance can appear under two
 * parents; the row key keeps each occurrence distinct while `path` keys the rendered test ids.
 */
export function flattenPipeline(
  pipeline: ExplainedPipeline,
  depth = 0,
  path = pipeline.id,
  keyPrefix = pipeline.id,
): ExplainRow[] {
  const rows: ExplainRow[] = [
    { kind: 'pipeline', key: `${keyPrefix}:pipeline`, depth, path, pipeline },
  ]
  for (const step of pipeline.steps) {
    const stepPath = `${path}/${step.index}`
    rows.push({
      kind: 'step',
      key: `${keyPrefix}:step:${step.index}`,
      depth,
      path,
      pipeline,
      step,
    })
    for (const child of step.nested ?? []) {
      rows.push(...flattenPipeline(child, depth + 1, `${stepPath}/${child.id}`, `${stepPath}`))
    }
  }
  return rows
}

/** Rows of every top-level pipeline in the runnable, ready for one `v-for`. */
export function flattenExplanation(explanation: PipelineExplanation): ExplainRow[] {
  const rows: ExplainRow[] = []
  for (const pipeline of explanation.runnable.pipelines) {
    rows.push(...flattenPipeline(pipeline))
  }
  return rows
}

/** Every flattened step row that runs the named tool. */
export function findToolSteps(explanation: PipelineExplanation, toolName: string): ExplainRow[] {
  return flattenExplanation(explanation).filter(
    (row) => row.kind === 'step' && row.step?.type === 'tool' && row.step.name === toolName,
  )
}

/** Rows of one pipeline (top-level or nested) plus every pipeline nested under it. */
export function pipelineRows(rows: readonly ExplainRow[], path: string): ExplainRow[] {
  const prefix = `${path}/`
  return rows.filter((row) => row.path === path || row.path.startsWith(prefix))
}
