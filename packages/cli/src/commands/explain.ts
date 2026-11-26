import { format } from 'node:util'
import { buildExplanation as buildExplanationCore } from '@mt/core'
import type {
  ExplainedPipeline,
  ExplainedRunnable,
  ExplainedRuntime,
  ExplainedStep,
  PipelineExplanation,
  RetryPolicy,
} from '@mt/core'
// URI schemes must be registered here: core's explanation resolves them, but the webui deliberately
// does not import @mt/waypoint, so nothing else registers them for the CLI.
import '@mt/waypoint'
import { registerConfiguredFilters } from '../utils/filters-config.js'

/**
 * `mt explain <pipeline.ts>` — describe the declared dataflow without running it.
 *
 * The pipeline module is imported (top-level module code runs, exactly like
 * `mt run`), but no Runner/source/tool/target/lifecycle hook is started and no
 * `.mt/runs/<runId>/` directory is created.
 *
 * The explanation model itself lives in `@mt/core` (packages/core/src/pipeline-explanation.ts) so
 * `@mt/webui` can build the same model without importing the CLI. This module keeps the CLI-only
 * parts: argument parsing, stdout capture and Markdown rendering.
 *
 * Usage: mt explain <pipeline.ts> [--pipeline <name>] [--json]
 */

export type {
  ExplainedPipeline,
  ExplainedRunnable,
  ExplainedRuntime,
  ExplainedStep,
  PipelineExplanation,
} from '@mt/core'

export interface ExplainOptions {
  /** Machine-readable JSON instead of Markdown. */
  json?: boolean
}

/** Parse and validate `mt explain` arguments. */
export function parseExplainArgs(args: string[]): {
  pipelineFile?: string
  pipelineName?: string
  options: ExplainOptions
  help: boolean
} {
  let pipelineFile: string | undefined
  let pipelineName: string | undefined
  let json = false
  let help = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '-h' || arg === '--help') {
      help = true
      continue
    }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--pipeline') {
      const value = args[++i]
      if (!value || value.startsWith('-')) {
        throw new Error('--pipeline requires a named export')
      }
      pipelineName = value
      continue
    }
    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    if (pipelineFile) throw new Error(`Unexpected argument: ${arg}`)
    pipelineFile = arg
  }

  return { pipelineFile, pipelineName, options: { json }, help }
}

export async function explainCommand(args: string[]): Promise<void> {
  let parsed: ReturnType<typeof parseExplainArgs>
  try {
    parsed = parseExplainArgs(args)
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
    console.error('Usage: mt explain <pipeline.ts> [--pipeline <name>] [--json]')
    process.exit(1)
    return
  }

  if (parsed.help) {
    printExplainHelp()
    return
  }
  if (!parsed.pipelineFile) {
    console.error('Error: a pipeline file is required')
    console.error('Usage: mt explain <pipeline.ts> [--pipeline <name>] [--json]')
    console.error('  Describe the declared dataflow without executing sources, tools or targets')
    process.exit(1)
    return
  }

  try {
    const explanation = await buildExplanation(
      parsed.pipelineFile,
      parsed.pipelineName,
      process.cwd(),
    )
    if (parsed.options.json) {
      console.log(JSON.stringify(explanation, null, 2))
    } else {
      console.log(renderExplanation(explanation))
    }
  } catch (error) {
    console.error(
      `Error explaining pipeline: ${error instanceof Error ? error.message : String(error)}`,
    )
    process.exit(1)
  }
}

function printExplainHelp(): void {
  console.log(`Usage: mt explain <pipeline.ts> [--pipeline <name>] [--json]

Describe how a declared pipeline will flow without executing it.

Options:
  --pipeline <name>  Select a named export (pipeline or process)
  --json             Emit a machine-readable explanation
  -h, --help         Show this help

The module is imported (top-level code runs), but no Runner, source, tool, target
or lifecycle hook is started. No run id or .mt/runs/<runId>/ directory is created.`)
}

/** Build the explanation model, capturing anything the module prints on import. */
export async function buildExplanation(
  pipelineFile: string,
  pipelineName: string | undefined,
  projectRoot: string,
): Promise<PipelineExplanation> {
  // Registered here as well as in core: the CLI wiring stays visible to the architectural test
  // that guards "filters registered before the pipeline module loads" (idempotent per root).
  await registerConfiguredFilters(projectRoot)
  return captureStdoutToStderr(() => buildExplanationCore(pipelineFile, pipelineName, projectRoot))
}

/**
 * Keep stdout clean for `--json`: pipeline modules run their top-level code on import, so any
 * `console.log`/`process.stdout.write` output is captured here and replayed on stderr.
 *
 * This stays in the CLI on purpose: in a server process the patch would swallow the server's own
 * stdout and race with concurrent requests.
 */
async function captureStdoutToStderr<T>(run: () => Promise<T>): Promise<T> {
  const originalWrite = process.stdout.write
  const consoleMethods = ['log', 'info', 'debug'] as const
  const originalConsole = consoleMethods.map((name) => [name, console[name]] as const)
  let captured = ''
  let patchedWrite = false

  try {
    process.stdout.write = ((
      chunk: string | Uint8Array,
      encoding?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void,
    ): boolean => {
      if (typeof chunk === 'string') captured += chunk
      else {
        const encodingName = typeof encoding === 'string' ? encoding : 'utf8'
        captured += Buffer.from(chunk).toString(encodingName)
      }
      const done = typeof encoding === 'function' ? encoding : callback
      done?.(null)
      return true
    }) as typeof process.stdout.write
    patchedWrite = process.stdout.write !== originalWrite
  } catch {
    // Some runtimes expose stdout.write as a non-writable native binding; the console
    // patch below is enough there.
    patchedWrite = false
  }

  // Some test runners replace console.log with a custom stream that bypasses
  // process.stdout.write; capture those methods explicitly too.
  for (const name of consoleMethods) {
    console[name] = (...args: unknown[]): void => {
      captured += `${format(...args)}\n`
    }
  }

  try {
    return await run()
  } finally {
    if (patchedWrite) {
      try {
        process.stdout.write = originalWrite
      } catch {
        // nothing to restore on runtimes that refused the patch
      }
    }
    for (const [name, method] of originalConsole) console[name] = method
    if (captured.length > 0) process.stderr.write(captured)
  }
}

function formatRetry(retry: RetryPolicy): string {
  const cap = retry.maxBackoffMs !== undefined ? `, maxBackoffMs=${retry.maxBackoffMs}` : ''
  return `${retry.strategy}(max=${retry.max}, backoffMs=${retry.backoffMs}${cap})`
}

const CREDENTIAL_PATTERN = /(?:key|token|secret|password|passwd|credential|auth)/i

/** Render non-secret env defaults; a value that looks like a credential is replaced by its key. */
function formatEnvDefaults(envDefaults: Record<string, string>): string {
  return Object.entries(envDefaults)
    .map(([key, value]) => {
      if (value === '***' || CREDENTIAL_PATTERN.test(key) || CREDENTIAL_PATTERN.test(value)) {
        return `\`${mdCell(key)}\``
      }
      return `\`${mdCell(`${key}=${value}`)}\``
    })
    .join(', ')
}

function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/** Render a {@link PipelineExplanation} as Markdown for humans and coding agents. */
export function renderExplanation(explanation: PipelineExplanation): string {
  const lines: string[] = []
  lines.push(`# mt explain — ${explanation.file}`)
  lines.push('')
  lines.push(
    '> **Explain only.** The pipeline module is imported (top-level code runs), but no Runner,',
  )
  lines.push(
    '> source, tool, target or lifecycle hook is started. No run id, state, log, artifact or',
  )
  lines.push('> cache entry is created.')
  lines.push('')
  lines.push(`- Project: \`${explanation.project.name}\` (\`${explanation.project.root}\`)`)
  lines.push(`- Runnable: ${runnableLabel(explanation.runnable)}`)
  if (explanation.llm) {
    const declared = [
      explanation.llm.tool !== undefined ? `tool \`${explanation.llm.tool}\`` : undefined,
      explanation.llm.model !== undefined ? `model \`${explanation.llm.model}\`` : undefined,
    ].filter((value): value is string => value !== undefined)
    lines.push(
      `- LLM (mt.json): ${declared.length > 0 ? declared.join('; ') : 'tool and model not declared'}. ${explanation.llm.note}`,
    )
  }
  lines.push(
    `- Project fallback defaults: retry \`${formatRetry(explanation.defaults.retry)}\`; onError \`${explanation.defaults.onError}\`; concurrency \`${explanation.defaults.concurrency}\``,
  )
  lines.push(`  ${explanation.defaultsNote}`)
  lines.push('')
  renderHooks(lines, explanation.runtime)
  renderRuntime(lines, explanation.runtime)
  renderWarnings(lines, explanation.warnings)

  if (explanation.runnable.kind === 'process') {
    const proc = explanation.runnable
    lines.push('## Process execution')
    lines.push('')
    lines.push(
      `Process \`${proc.id}\` has ${proc.pipelineCount} pipeline(s) in \`${proc.mode ?? 'sync'}\` mode.`,
    )
    lines.push(
      proc.mode === 'parallel'
        ? 'Each pipeline gets its own Runner/run id and they run concurrently.'
        : 'Each pipeline gets its own Runner/run id and they run one after another; the first failure stops the process.',
    )
    lines.push('')
    for (const [index, pipeline] of proc.pipelines.entries()) {
      lines.push(`${index + 1}. \`${pipeline.id}\` (${pipeline.stepCount} steps)`)
    }
    lines.push('')
  }

  for (const [index, pipeline] of explanation.runnable.pipelines.entries()) {
    const label =
      explanation.runnable.kind === 'process'
        ? `Pipeline ${index + 1} of ${explanation.runnable.pipelineCount}`
        : 'Pipeline'
    renderPipeline(lines, pipeline, 2, label, true)
  }

  return lines.join('\n')
}

function runnableLabel(runnable: ExplainedRunnable): string {
  if (runnable.kind === 'process') {
    return `process \`${runnable.id}\` (${runnable.pipelineCount} pipelines, mode \`${runnable.mode ?? 'sync'}\`)`
  }
  return `pipeline \`${runnable.id}\``
}

function renderHooks(lines: string[], runtime: ExplainedRuntime): void {
  lines.push('## Lifecycle hooks (executed by `mt run`, never by `mt explain`)')
  lines.push('')
  const declared = Object.entries(runtime.hooks).filter(([, value]) => value !== undefined)
  if (declared.length === 0) {
    lines.push('No lifecycle hooks are declared in `mt.json`.')
  } else {
    lines.push('| Hook | Pipeline file | When |')
    lines.push('|---|---|---|')
    const when: Record<string, string> = {
      start: 'before the main pipeline; a failure fails the run',
      end: 'after the run, on success or failure',
      error: 'after the main pipeline fails',
      stop: 'on Ctrl-C / pause',
      exit: 'last, before the process exits',
    }
    for (const [name, file] of declared) {
      lines.push(`| \`${name}\` | \`${file}\` | ${when[name] ?? ''} |`)
    }
  }
  lines.push('')
}

function renderRuntime(lines: string[], runtime: ExplainedRuntime): void {
  lines.push('## Run lifecycle, events and logs (created by `mt run`)')
  lines.push('')
  lines.push(
    'State machine: `pending` → `running` → {`done` | `failed`}; pause: `running` → `paused` → `resumed` → `running`; `mt resume` re-runs a failed/paused run.',
  )
  lines.push(`  ${runtime.stateMachineNote}`)
  lines.push('')
  lines.push('Event ordering:')
  lines.push('')
  for (const order of runtime.eventOrder) lines.push(`- ${order}`)
  lines.push('')
  lines.push(`Event types: ${runtime.eventTypes.map((s) => `\`${s}\``).join(', ')}.`)
  lines.push('')
  lines.push(`Run directory: \`${runtime.runDir}\`; cache directory: \`${runtime.cacheDir}\``)
  lines.push('')
  lines.push('| Path | Contents |')
  lines.push('|---|---|')
  for (const [file, description] of Object.entries(runtime.files)) {
    lines.push(`| \`${file}\` | ${mdCell(description)} |`)
  }
  lines.push('')
  lines.push(
    'Step ids use `<type>-<config.name ?? type>-<seq>`; `<seq>` is a global counter assigned by the',
  )
  lines.push('Runner in execution order. Source/target steps usually have no `config.name`, hence')
  lines.push(
    '`source-source-<seq>` / `target-target-<seq>`. A `step-done` is emitted only when the Runner',
  )
  lines.push(
    "reaches and exhausts that step's stream (or finishes the target write). A downstream throw or",
  )
  lines.push(
    'early consumer exit stops before the boundary, so upstream steps can lack the event; a tool step',
  )
  lines.push(
    'with no instance returns its upstream stream unchanged and never emits one. For fork, batch and',
  )
  lines.push(
    'subflow, the checkpoint-node id is also the id of the nested-completion `step-done` event.',
  )
  lines.push(
    '`logs/<stepId>.log` is created lazily on the first log line for that id, with every character',
  )
  lines.push(
    'outside `[A-Za-z0-9._-]` replaced by `_` (for example `fork-views-2/fork-0/branch-1` ->',
  )
  lines.push(
    '`fork-views-2_fork-0_branch-1.log`). Reached steps get at least the engine config line; steps',
  )
  lines.push(
    'never reached, and nested checkpoint nodes that log nothing, get no log file. The checkpoint',
  )
  lines.push(
    'tree is `root` plus flat child nodes; node ids encode the fork/subflow/batch path (`<n>`,',
  )
  lines.push('`<parent>` and `<branch>` are zero-based).')
  lines.push(
    'Resume uses `state.json` (checkpoint tree + source cursor); it keeps the run id and emits no new `started`.',
  )
  lines.push('')
}

function renderWarnings(lines: string[], warnings: string[]): void {
  if (warnings.length === 0) return
  lines.push('## Warnings')
  lines.push('')
  for (const warning of warnings) lines.push(`- ${warning}`)
  lines.push('')
}

function renderPipeline(
  lines: string[],
  pipeline: ExplainedPipeline,
  level: number,
  label: string,
  envDefaultsApplied: boolean,
): void {
  const heading = '#'.repeat(Math.min(level, 6))
  lines.push(`${heading} ${label}: \`${pipeline.id}\``)
  lines.push('')
  lines.push(
    `Retry: \`${formatRetry(pipeline.retry)}\`; onError: \`${pipeline.onError}\`; steps: ${pipeline.stepCount}.`,
  )
  lines.push('')
  lines.push(
    'The pipeline-level policy is the inherited baseline; tool steps show their effective policy after step/pipeline/project merge.',
  )
  lines.push('')
  if (pipeline.envDefaults && Object.keys(pipeline.envDefaults).length > 0) {
    lines.push(`Env defaults: ${formatEnvDefaults(pipeline.envDefaults)}.`)
    lines.push(
      envDefaultsApplied
        ? 'Applied by Runner to the run env only when the key is not already set in process.env or the mt.json env.'
        : "Not applied by Runner: envDefaults are read only from the runnable's top-level pipeline.",
    )
    lines.push('')
  }
  lines.push(`${'#'.repeat(Math.min(level + 1, 6))} Dataflow`)
  lines.push('')
  lines.push('```text')
  if (pipeline.steps.length === 0) lines.push('(no steps declared)')
  else lines.push(...dataflowLines(pipeline))
  lines.push('```')
  lines.push('')
  lines.push(`${'#'.repeat(Math.min(level + 1, 6))} Steps`)
  lines.push('')
  lines.push('| # | Kind | What it does | Cardinality | Step id / event id |')
  lines.push('|---|---|---|---|---|')
  for (const step of pipeline.steps) {
    const policy = step.retry
      ? `retry \`${formatRetry(step.retry)}\`; onError \`${step.onError}\`${
          step.cacheable ? '; cacheable' : ''
        }${step.idempotent ? '; idempotent' : ''}`
      : ''
    const concurrency =
      step.concurrency !== undefined ? `concurrency \`${step.concurrency}\`` : undefined
    const parallel = step.parallel
      ? `parallel: ${step.parallelNote ?? 'branches run in parallel'}`
      : undefined
    const detail = [step.description, policy, concurrency, parallel].filter(Boolean).join('; ')
    const ids = [
      `step: \`${step.stepIdPattern}\``,
      step.eventStepId ? `event: \`${step.eventStepId}\`` : undefined,
      step.checkpointNode ? `node/event: \`${step.checkpointNode}\`` : undefined,
    ]
      .filter((value): value is string => value !== undefined)
      .join('<br>')
    lines.push(
      `| ${step.index} | \`${step.type}\` | ${mdCell(detail)} | ${mdCell(step.cardinality)} | ${ids} |`,
    )
  }
  lines.push('')
  if (pipeline.steps.some((step) => step.concurrency !== undefined)) {
    lines.push(
      'Tool items run through ordered `mapConcurrent`, so output order is preserved even when `concurrency` > 1.',
    )
    lines.push('')
  }

  for (const step of pipeline.steps) {
    if (!step.nested || step.nested.length === 0) continue
    let relation = 'nested pipeline'
    if (step.type === 'fork' && step.nested.length > 1) relation = 'branch'
    else if (step.type === 'batch') relation = 'batch scope'
    for (const [index, nested] of step.nested.entries()) {
      const suffix =
        step.nested.length > 1 ? ` (${relation} ${index + 1} of ${step.nested.length})` : ''
      renderPipeline(
        lines,
        nested,
        level + 1,
        `Nested pipeline from step ${step.index}${suffix}`,
        false,
      )
    }
  }
}

function dataflowLines(pipeline: ExplainedPipeline): string[] {
  const lines: string[] = []
  for (const step of pipeline.steps) {
    const prefix = step.index === 1 ? '' : '  → '
    const indent = step.index === 1 ? '' : '  '
    lines.push(`${prefix}${dataflowDetail(step)}`)
    if (!step.nested || step.nested.length === 0) continue
    for (const [index, nested] of step.nested.entries()) {
      const branchLabel = step.nested.length > 1 ? `branch ${index + 1}: ` : ''
      lines.push(`${indent}    ↳ ${branchLabel}${nested.id}`)
      for (const nestedLine of dataflowLines(nested)) {
        lines.push(`${indent}      ${nestedLine}`)
      }
    }
  }
  return lines
}

function dataflowDetail(step: ExplainedStep): string {
  switch (step.type) {
    case 'source':
      return `source ${step.uri ?? ''}`
    case 'target':
      return `target ${step.uri ?? ''}`
    case 'tool':
      return `tool ${step.name ?? '<unnamed>'}`
    case 'flatmap':
      return 'flatMap (1 → N)'
    case 'split':
      return `split ${step.name ?? ''} (1 → N)`
    case 'tap':
      return 'tap (observe)'
    case 'batch':
      return step.nested ? `batch (scope ${step.nested[0]?.id ?? ''})` : 'batch'
    case 'fork':
      return `fork ${step.nested?.length ?? 0} pipeline(s)${step.parallel ? ' (parallel)' : ''}`
    case 'subflow':
      return `subflow ${step.nested?.[0]?.id ?? ''}`
    default:
      return step.type
  }
}
