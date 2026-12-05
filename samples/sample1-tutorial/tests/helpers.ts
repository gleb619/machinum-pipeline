import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { lintLineParity } from '@mt/tools'

export const SAMPLE_DIR = resolve(import.meta.dirname, '..')
export const MT_BIN = join(SAMPLE_DIR, 'node_modules', '@mt', 'cli', 'dist', 'index.js')
export const TSX_BIN = join(SAMPLE_DIR, 'node_modules', '.bin', 'tsx')
export const CHAPTERS = join(SAMPLE_DIR, 'chapters')

export const BASE_ENV = {
  ...process.env,
  NODE_OPTIONS: '--import tsx',
  MT_LLM_TOOL: 'mock',
  // A host-level `~/.mt/vault.json` is unrelated to these sample pipelines, and an invalid
  // one (e.g. a legacy plaintext apiKey) would fail the run before the pipeline starts.
  // Point at a path that never exists so every run is hermetic.
  MT_VAULT: join(tmpdir(), `mt-sample1-vault-${process.pid}.json`),
}

export interface RunOptions {
  pipeline?: string
  env?: Record<string, string>
  timeout?: number
  /** Project root of the run (default: the sample itself). */
  cwd?: string
}

/** Run one pipeline file (optionally a named export) and return its stdout. */
export function run(file: string, options: RunOptions = {}): string {
  // With a private project root `./pipelines/…` would resolve inside it, so name the module
  // absolutely; only the project root (and therefore every relative URI) moves.
  const target = options.cwd ? join(SAMPLE_DIR, 'pipelines', file) : `./pipelines/${file}`
  const args = ['run', target]
  if (options.pipeline) args.push('--pipeline', options.pipeline)
  return execFileSync(process.execPath, [MT_BIN, ...args], {
    cwd: options.cwd ?? SAMPLE_DIR,
    encoding: 'utf-8',
    stdio: 'pipe',
    env: { ...BASE_ENV, ...options.env },
    timeout: options.timeout ?? 60_000,
  })
}

/**
 * A throwaway project root for one test file.
 *
 * `mt run` takes the project root from its cwd, so a run inside this directory keeps relative
 * URIs (`jsonl://./input/…`, `@en` → `chapters/en`) and the `.mt/` checkpoint tree out of the
 * sample folders other test files create, assert on and delete — which is what lets two such
 * files run concurrently. It sits under the sample so `--import tsx` and the `@mt/*` imports
 * still resolve through its parent; only the run cwd is private.
 */
export async function privateProject(name: string, uris: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(SAMPLE_DIR, `tmp-${name}-`))
  await writeFile(
    join(root, 'mt.json'),
    `${JSON.stringify({ project: { name }, uris, settings: { 'llm.tool': 'mock' } }, null, 2)}\n`,
    'utf-8',
  )
  await mkdir(join(root, 'chapters'), { recursive: true })
  return root
}

export function runScript(script: string, args: string[] = [], timeout = 30_000): string {
  return execFileSync(TSX_BIN, [script, ...args], {
    cwd: SAMPLE_DIR,
    encoding: 'utf-8',
    stdio: 'pipe',
    env: BASE_ENV,
    timeout,
  })
}

/** Write a JSONL file of `{ item }` envelopes. */
export async function writeJsonl(path: string, items: unknown[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${items.map((item) => JSON.stringify({ item })).join('\n')}\n`, 'utf-8')
}

/**
 * Empties a directory while keeping its tracked `.gitkeep`, so a test run never deletes a
 * repository file. A directory without a `.gitkeep` (an output directory) is removed entirely.
 */
async function cleanPath(path: string): Promise<void> {
  const stats = await lstat(path).catch(() => undefined)
  if (!stats?.isDirectory()) {
    await rm(path, { recursive: true, force: true })
    return
  }
  let keepsGitkeep = false
  for (const name of await readdir(path)) {
    if (name === '.gitkeep') {
      keepsGitkeep = true
      continue
    }
    await rm(join(path, name), { recursive: true, force: true })
  }
  if (!keepsGitkeep) await rm(path, { recursive: true, force: true })
}

/** Remove generated files/directories; missing paths are ignored. */
export async function clean(...paths: string[]): Promise<void> {
  await Promise.all(paths.map((path) => cleanPath(path)))
}

/** The JSON object of every structured log line (`... <message> {json}`). */
export function logs(stdout: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const line of stdout.split('\n')) {
    const start = line.indexOf('{')
    if (start === -1) continue
    try {
      out.push(JSON.parse(line.slice(start)) as Record<string, unknown>)
    } catch {
      // Not a JSON log line.
    }
  }
  return out
}

/** `lintLineParity` over every `chapter*.md` of two directories (`failed` = any hard error). */
export async function parity(enDir: string, ruDir: string) {
  const codes: string[] = []
  let failed = false
  for (const file of (await readdir(enDir)).filter((name) => name.endsWith('.md'))) {
    const en = await readFile(join(enDir, file), 'utf-8')
    const ru = await readFile(join(ruDir, file), 'utf-8')
    const report = lintLineParity(en, ru)
    if (!report.ok) failed = true
    codes.push(...report.issues.map((issue) => issue.code))
  }
  return { failed, codes }
}
