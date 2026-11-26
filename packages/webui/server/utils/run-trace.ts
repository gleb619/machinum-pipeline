import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunStepTrace } from '@mt/core/types.js'

/**
 * Read the opt-in per-step execution trace (`.mt/runs/<id>/steps.jsonl`).
 *
 * Append-only JSONL: a crash can leave a truncated last line, so every malformed line is
 * skipped instead of failing the whole read. A missing file is a normal (untraced) run.
 */
export async function readRunTrace(runDir: string): Promise<RunStepTrace[]> {
  let content: string
  try {
    content = await readFile(join(runDir, 'steps.jsonl'), 'utf-8')
  } catch {
    return []
  }

  const traces: RunStepTrace[] = []
  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isTrace(parsed)) traces.push(parsed)
    } catch {
      // Skip the truncated/malformed line.
    }
  }
  return traces
}

function isTrace(value: unknown): value is RunStepTrace {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.stepId === 'string' &&
    typeof entry.index === 'number' &&
    (entry.state === 'done' || entry.state === 'failed')
  )
}
