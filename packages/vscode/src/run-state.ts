export interface RunStateView {
  readonly runId: string
  readonly pipelineId?: string
  readonly state?: string
  readonly startedAt?: string
}

/** Parse `.mt/runs/<id>/state.json` into the tree row; a broken file keeps the directory name. */
export function parseRunState(bytes: Uint8Array, fallbackId: string): RunStateView {
  let value: Partial<RunStateView>
  try {
    value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<RunStateView>
  } catch {
    return { runId: fallbackId }
  }
  return {
    runId: typeof value.runId === 'string' ? value.runId : fallbackId,
    ...(typeof value.pipelineId === 'string' ? { pipelineId: value.pipelineId } : {}),
    ...(typeof value.state === 'string' ? { state: value.state } : {}),
    ...(typeof value.startedAt === 'string' ? { startedAt: value.startedAt } : {}),
  }
}

/** Codicon name for a run state (status bar and tree rows share the vocabulary). */
export function runIcon(state: string | undefined): string {
  switch (state) {
    case 'done':
      return 'pass'
    case 'failed':
      return 'error'
    case 'running':
      return 'sync~spin'
    case 'paused':
    case 'checkpoint':
      return 'debug-pause'
    default:
      return 'circle-outline'
  }
}
