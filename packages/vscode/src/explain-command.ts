import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PipelineExplanationView } from './explain-model'

const execFileAsync = promisify(execFile)

export interface ExecResult {
  readonly stdout: string
  readonly stderr: string
}

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly maxBuffer: number },
) => Promise<ExecResult>

export interface ExplainRequest {
  readonly cliPath: string
  readonly cwd: string
  readonly pipelineFile: string
  readonly pipelineName?: string
  readonly exec?: ExecFileFn
}

/** Run `mt explain --json` for one pipeline file and return the parsed model. */
export async function runExplain(request: ExplainRequest): Promise<PipelineExplanationView> {
  const args = ['explain', request.pipelineFile, '--json']
  if (request.pipelineName) args.push('--pipeline', request.pipelineName)
  const exec = request.exec ?? defaultExec
  const result = await exec(request.cliPath, args, {
    cwd: request.cwd,
    maxBuffer: 16 * 1024 * 1024,
  })
  return parseExplanation(result.stdout)
}

const defaultExec: ExecFileFn = async (file, args, options) =>
  execFileAsync(file, [...args], options)

/** Parse stdout; pipeline modules print on import, so only the JSON line is kept. */
export function parseExplanation(raw: string): PipelineExplanationView {
  const text = raw.trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('mt explain returned no JSON')
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new Error('mt explain returned malformed JSON')
  }
  return requireExplanation(parsed)
}

function requireExplanation(value: unknown): PipelineExplanationView {
  if (typeof value !== 'object' || value === null) throw new Error('mt explain returned no model')
  const runnable = (value as { runnable?: unknown }).runnable
  if (typeof runnable !== 'object' || runnable === null) {
    throw new Error('mt explain model has no runnable')
  }
  const pipelines = (runnable as { pipelines?: unknown }).pipelines
  if (!Array.isArray(pipelines)) throw new Error('mt explain model has no pipelines')
  return value as PipelineExplanationView
}
