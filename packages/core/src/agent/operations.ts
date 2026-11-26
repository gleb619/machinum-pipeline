import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { atomicWriteFile } from '../atomic.js'
import { DEFAULT_MT_CONFIG, loadGlobalContext, readMtConfig } from '../config.js'
import { registerConfiguredFilters } from '../configured-filters.js'
import { discoverPipelines } from '../discovery.js'
import { Runner } from '../engine/runner.js'
import { buildExplanation } from '../pipeline-explanation.js'
import type { PipelineExplanation } from '../pipeline-explanation.js'
import { isProcess } from '../process.js'
import { loadRunnable } from '../runnable-loader.js'
import { Store } from '../store.js'
import { loadVault, maskVault } from '../vault.js'
import type { AgentToolArgs, AgentToolContext } from './types.js'

interface RunStateSummary {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
}

function str(args: AgentToolArgs, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function requiredStr(args: AgentToolArgs, key: string, tool: string): string {
  const value = str(args, key)
  if (!value) throw new Error(`${tool} requires "${key}"`)
  return value
}

function bool(args: AgentToolArgs, key: string): boolean {
  return args[key] === true
}

/** Resolve an agent-supplied path, refusing anything outside the project root. */
function projectPath(ctx: AgentToolContext, file: string): string {
  const root = resolve(ctx.cwd)
  const full = resolve(root, file)
  const rel = relative(root, full)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes the project root: ${file}`)
  }
  return full
}

/** `mt_init`: scaffold mt.json, .mt/ and pipelines/ (never overwrites without force). */
export async function mtInit(args: AgentToolArgs, ctx: AgentToolContext): Promise<string> {
  const configPath = join(ctx.cwd, 'mt.json')
  let exists = false
  try {
    await stat(configPath)
    exists = true
  } catch {
    // absent — safe to create
  }
  if (exists && !bool(args, 'force')) {
    return `mt.json already exists at ${configPath}; pass force: true to overwrite it.`
  }

  const projectName = str(args, 'name') ?? 'my-book-project'
  const config = {
    ...DEFAULT_MT_CONFIG,
    project: { ...DEFAULT_MT_CONFIG.project, name: projectName },
  }
  await atomicWriteFile(configPath, `${JSON.stringify(config, null, 2)}\n`, {
    createParent: true,
  })
  const store = new Store(join(ctx.cwd, '.mt'))
  await store.ensureDir('runs')
  await store.ensureDir('cache')
  await mkdir(join(ctx.cwd, 'pipelines'), { recursive: true })
  return `Created ${configPath}, .mt/runs, .mt/cache and pipelines/. Next: add a pipeline file and run it with mt_run.`
}

async function readRuns(cwd: string, limit: number): Promise<RunStateSummary[]> {
  const runsDir = join(cwd, '.mt', 'runs')
  let ids: string[]
  try {
    ids = await readdir(runsDir)
  } catch {
    return []
  }
  const runs: RunStateSummary[] = []
  for (const runId of ids) {
    try {
      const raw = await readFile(join(runsDir, runId, 'state.json'), 'utf-8')
      const state = JSON.parse(raw) as Partial<RunStateSummary>
      if (typeof state.pipelineId !== 'string' || typeof state.state !== 'string') continue
      runs.push({
        runId,
        pipelineId: state.pipelineId,
        state: state.state,
        startedAt: typeof state.startedAt === 'string' ? state.startedAt : '',
      })
    } catch {
      // A run directory without a readable state is not listed.
    }
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return runs.slice(0, limit)
}

/** `mt_list`: declared pipelines and, unless disabled, recent runs. */
export async function mtList(args: AgentToolArgs, ctx: AgentToolContext): Promise<string> {
  const pipelines = await discoverPipelines(ctx.cwd)
  const lines = ['Pipelines:']
  if (pipelines.length === 0) lines.push('  (none declared in mt.json)')
  for (const pipeline of pipelines) {
    lines.push(`  ${pipeline.declared} -> ${pipeline.path}`)
  }
  if (args.runs !== false) {
    const runs = await readRuns(ctx.cwd, 10)
    lines.push('', 'Recent runs:')
    if (runs.length === 0) lines.push('  (none)')
    for (const run of runs) {
      lines.push(`  ${run.runId}  ${run.pipelineId}  ${run.state}  ${run.startedAt}`)
    }
  }
  return lines.join('\n')
}

function summarizeExplanation(explanation: PipelineExplanation): string {
  const lines = [`${explanation.runnable.kind} ${explanation.runnable.id} (${explanation.file})`]
  if (explanation.runnable.kind === 'process') {
    lines.push(
      `  ${explanation.runnable.pipelineCount} pipelines, mode ${explanation.runnable.mode ?? 'sync'}`,
    )
  }
  for (const pipeline of explanation.runnable.pipelines) {
    lines.push(`  pipeline ${pipeline.id}: ${pipeline.stepCount} steps`)
    for (const step of pipeline.steps) {
      const label = step.name ? `${step.type} ${step.name}` : step.type
      const uri = step.uri ? ` ${step.uri}` : ''
      lines.push(`    ${step.index}. ${label}${uri} — ${step.description}`)
    }
  }
  for (const warning of explanation.warnings) lines.push(`  warning: ${warning}`)
  return lines.join('\n')
}

/** `mt_explain`: build the explanation model and return a compact summary. */
export async function mtExplain(args: AgentToolArgs, ctx: AgentToolContext): Promise<string> {
  const file = requiredStr(args, 'pipeline', 'mt_explain')
  const name = str(args, 'name')
  const explanation = await buildExplanation(projectPath(ctx, file), name, ctx.cwd)
  return summarizeExplanation(explanation)
}

/** `mt_run`: execute one pipeline or process and report the run id(s). */
export async function mtRun(args: AgentToolArgs, ctx: AgentToolContext): Promise<string> {
  const file = requiredStr(args, 'pipeline', 'mt_run')
  const name = str(args, 'name')
  await registerConfiguredFilters(ctx.cwd)
  const runnable = await loadRunnable(projectPath(ctx, file), name, { projectRoot: ctx.cwd })
  const global = await loadGlobalContext(ctx.cwd)

  if (isProcess(runnable)) {
    const runIds: string[] = []
    await runnable.run(global, {
      pipelineFile: file,
      pipelineName: name,
      onRunner: (runner, pipeline) => {
        const runId = runner.getRunId()
        if (runId) runIds.push(`${pipeline.id}: ${runId}`)
      },
    })
    return `Ran process ${runnable.id}. Runs:\n${runIds.join('\n') || '(no run ids)'}`
  }

  const runner = new Runner(runnable, global, {
    pipelineFile: file,
    pipelineName: name,
  })
  const started = runner.start()
  const runId = runner.getRunId()
  await started
  return `Ran pipeline ${runnable.id}. Run id: ${runId ?? '(unknown)'}. State: done.`
}

/** `mt_info`: effective project summary with vault secrets masked. */
export async function mtInfo(args: AgentToolArgs, ctx: AgentToolContext): Promise<string> {
  const config = await readMtConfig(ctx.cwd)
  const vault = await loadVault(ctx.cwd, process.env)
  const masked = maskVault(vault)
  const limit = typeof args.runs === 'number' && args.runs > 0 ? Math.floor(args.runs) : 5
  const runs = await readRuns(ctx.cwd, limit)
  const entries = Object.entries(masked.entries).map(([name, entry]) => {
    const model = entry.defaultModel ?? entry.models?.[0] ?? '(no model)'
    return `  ${name}: ${entry.provider} ${model}${entry.baseUrl ? ` @ ${entry.baseUrl}` : ''}`
  })
  const lines = [
    `Project: ${config.project?.name ?? DEFAULT_MT_CONFIG.project.name}`,
    `Root: ${ctx.cwd}`,
    `Storage root: ${config.storage?.root ?? DEFAULT_MT_CONFIG.storage.root}`,
    `Pipelines: ${(config.pipelines ?? []).join(', ') || '(none)'}`,
    'Vault entries (secrets masked):',
    ...(entries.length > 0 ? entries : ['  (none)']),
    'Recent runs:',
    ...(runs.length > 0
      ? runs.map((run) => `  ${run.runId}  ${run.pipelineId}  ${run.state}  ${run.startedAt}`)
      : ['  (none)']),
  ]
  return lines.join('\n')
}
