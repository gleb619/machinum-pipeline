import type { CollectedInfo, RunInfo, SizeEntry } from './types.js'
import { timestampOf } from './util.js'

export function renderInfo({ info, secretsPaths }: CollectedInfo): string {
  const lines: string[] = []
  lines.push(`mt info — ${info.project.name}`)
  lines.push(`Root: ${info.project.root}`)
  lines.push(
    `Config: ${info.project.configPath} (${info.project.configExists ? 'exists' : 'missing'})`,
  )
  lines.push(
    `Imports: ${info.project.imports.length > 0 ? info.project.imports.join(', ') : '(none)'}`,
  )
  lines.push('')
  lines.push('## Effective mt.json (secrets masked)')
  lines.push(JSON.stringify(info.config, null, 2))
  lines.push('')

  lines.push('## State (.mt)')
  lines.push(`Root: ${info.state.root}`)
  lines.push(`Exists: ${info.state.exists ? 'yes' : 'no'}`)
  lines.push(
    `Total: ${formatMb(info.state.totalBytes)} (${info.state.totalBytes} bytes, ${info.state.entries.reduce(
      (sum, entry) => sum + entry.files,
      0,
    )} files)`,
  )
  if (info.state.entries.length > 0) {
    lines.push('Breakdown:')
    for (const entry of info.state.entries) {
      lines.push(
        `  ${entryLabel(entry).padEnd(18)} ${formatMb(entry.bytes).padStart(10)}  ${entry.files} files`,
      )
    }
  }
  lines.push('')

  const runs = info.state.runs
  if (runs.total === 0) {
    lines.push('No runs recorded.')
  } else {
    const states = Object.keys(runs.byState)
      .sort()
      .map((state) => `${state} ${runs.byState[state]}`)
      .join(', ')
    lines.push(`Runs: ${runs.total} total (${states})`)
    if (runs.latest) {
      lines.push(
        `Latest: ${runs.latest.runId} (${runs.latest.pipelineId}) ${runs.latest.state}, started ${formatTimestamp(runs.latest.startedAt)}`,
      )
    }
    lines.push('')
    lines.push(renderRunTable(info.state.runList))
    if (info.state.runList.length < runs.total) {
      lines.push('')
      lines.push(`Showing ${info.state.runList.length} of ${runs.total} runs (--runs 0 = all).`)
    }
    lines.push('')
    lines.push('Slowest steps (latest run; event deltas, approximate for parallel runs)')
    const latest = info.state.runList[0]
    if (latest && latest.slowestSteps.length > 0) {
      for (const step of latest.slowestSteps) {
        lines.push(`  ${formatDuration(step.durationMs).padStart(10)}  ${step.stepId}`)
      }
    } else {
      lines.push('  (none)')
    }
  }
  lines.push('')

  lines.push('## Secrets (existence only)')
  lines.push(
    `envFile: ${info.secrets.envFile} (${info.secrets.envFilePresent ? 'present' : 'missing'})`,
  )
  lines.push(
    `vault: ${info.secrets.vaultFile} (${info.secrets.vaultPresent ? 'present' : 'missing'})`,
  )
  lines.push(
    `master key: ${info.secrets.masterKey} (project present: ${
      secretsPaths.projectMasterKeyPresent ? 'yes' : 'no'
    }, user present: ${secretsPaths.userMasterKeyPresent ? 'yes' : 'no'})`,
  )
  lines.push('')
  lines.push('## Runtime')
  lines.push(`node ${info.runtime.node} (${info.runtime.platform} ${info.runtime.arch})`)
  return lines.join('\n')
}

function renderRunTable(runs: RunInfo[]): string {
  const headers = [
    'Run',
    'Pipeline',
    'State',
    'Started',
    'Duration',
    'Size',
    'Steps done',
    'Dead letters',
  ]
  const rows = runs.map((run) => [
    shortRunId(run.runId),
    run.pipelineId,
    run.state,
    formatTimestamp(run.startedAt),
    formatDuration(run.durationMs),
    formatMb(run.sizeBytes),
    String(run.steps.done),
    String(run.deadLetters),
  ])
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index]?.length ?? 0)),
  )
  const renderRow = (row: string[]): string =>
    row
      .map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
      .join('  ')
      .trimEnd()
  return [
    renderRow(headers),
    renderRow(widths.map((width) => '-'.repeat(width))),
    ...rows.map(renderRow),
  ].join('\n')
}

function shortRunId(runId: string): string {
  return runId.length > 8 ? runId.slice(0, 8) : runId
}

function entryLabel(entry: SizeEntry): string {
  return entry.type === 'dir' ? `${entry.name}/` : entry.name
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatTimestamp(value: string): string {
  const ms = timestampOf(value)
  if (!Number.isFinite(ms)) return value
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
}

function formatDuration(ms: number): string {
  const rounded = Math.round(ms)
  if (rounded < 1000) return `${rounded}ms`
  if (rounded < 60_000) return `${(rounded / 1000).toFixed(2)}s`
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return `${minutes}m ${seconds}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}
