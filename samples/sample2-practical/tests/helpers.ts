import { execFileSync, spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export const SAMPLE_DIR = resolve(import.meta.dirname, '..')
export const MT_BIN = join(SAMPLE_DIR, 'node_modules', '@mt', 'cli', 'dist', 'index.js')
export const TSX_BIN = join(SAMPLE_DIR, 'node_modules', '.bin', 'tsx')
export const CHAPTERS = join(SAMPLE_DIR, 'chapters')
export const BOOK_DIR = resolve(SAMPLE_DIR, '../../books/book2')

/**
 * Keyless vault shared by every spawned run. The operator's gitignored `mt.local.json` may set
 * `settings.llm.use` to `vault://openrouter-loop/<model>`; that ref is expanded against the run
 * vault even when the mock answers. A keyless entry resolves offline (no plaintext key), so the
 * suite never depends on the operator's own vault. `ollama-loop` lets the candidate probe test
 * override that setting with a matching provider instead of tripping the provider-pin check.
 */
export const KEYLESS_VAULT = join(tmpdir(), `mt-test-vault-${process.pid}.json`)

writeFileSync(
  KEYLESS_VAULT,
  `${JSON.stringify({
    version: 1,
    entries: {
      'openrouter-loop': { provider: 'openrouter', baseUrl: 'http://127.0.0.1:1/v1' },
      'ollama-loop': { provider: 'ollama', baseUrl: 'http://127.0.0.1:1/v1' },
    },
  })}\n`,
  'utf-8',
)

export const BASE_ENV = {
  ...process.env,
  NODE_OPTIONS: '--import tsx',
  // Every test runs offline against the process mock: the operator's mt.local.json may name a
  // real backend, which must never be resolved from a test run.
  MT_LLM_TOOL: 'mock',
  // Point every spawned run at the shared keyless vault above, so a `vault://` ref in the
  // operator's mt.local.json resolves offline and a plaintext-key vault in the operator's
  // home/project is never read (a test that needs another entry passes its own MT_VAULT).
  MT_VAULT: KEYLESS_VAULT,
  // An operator's mt.local.json may carry `llm.candidates.<stage>`; the mock path probes them
  // and exits non-zero when one is down, which failed the merge gate. The empty object pins
  // every spawned run to "no candidates"; a test that needs candidates sets its own override.
  MT_CANDIDATES_JSON: '{}',
}

export interface RunOptions {
  /** Named export to run inside a phase file (default: its process). */
  pipeline?: string
  env?: Record<string, string>
  timeout?: number
  /** Project root to run in (default: the sample itself). */
  cwd?: string
}

export function run(file: string, options: RunOptions = {}): string {
  const target = isAbsolute(file) ? file : join(SAMPLE_DIR, 'pipelines', file)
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

export async function writeFileAt(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf-8')
}

/**
 * Creates a throwaway project root inside the sample directory. It holds the sample's `mt.json`
 * with the `book2` alias anchored absolutely and the operator's `imports` dropped, plus an empty
 * `chapters/`. A run in this root never reads or writes the sample's shared output tree, so a
 * live run and a test run cannot collide. Living under the sample keeps `tsx` and `@mt/*`
 * resolvable from the private root.
 */
export async function privateSampleRoot(name: string): Promise<string> {
  const root = await mkdtemp(join(SAMPLE_DIR, `.mt-${name}-`))
  await mkdir(join(root, 'chapters'), { recursive: true })
  const config = JSON.parse(await readFile(join(SAMPLE_DIR, 'mt.json'), 'utf-8')) as Record<
    string,
    unknown
  >
  const { imports: _operatorImports, ...own } = config
  const uris = own.uris as Record<string, string> | undefined
  own.uris = { ...uris, book2: `chapter://${BOOK_DIR}` }
  await writeFile(join(root, 'mt.json'), `${JSON.stringify(own, null, 2)}\n`, 'utf-8')
  return root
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

export async function clean(...paths: string[]): Promise<void> {
  await Promise.all(paths.map((path) => cleanPath(path)))
}

export function lintParity(enDir: string, ruDir: string, env: Record<string, string> = {}) {
  return spawnSync(TSX_BIN, ['lint-parity.ts', enDir, ruDir], {
    cwd: SAMPLE_DIR,
    encoding: 'utf-8',
    env: { ...process.env, ...env },
  })
}

/** Canonical normalized book of the sample (mt.json alias `@normalized`). */
export const NORMALIZED_DIR = join(CHAPTERS, 'normalized')

/**
 * Builds `chapters/normalized/` — the single corpus every preparation stage reads. CPU only
 * (`stats` needs no model, `split` is the renumbering pass), so `env` may point the run at a
 * narrowed `MT_ONLY_CHAPTERS` selection.
 */
export function normalizeBook(env: Record<string, string> = {}, cwd = SAMPLE_DIR): void {
  run('01-normalization.ts', { pipeline: 'stats', env, cwd, timeout: 120_000 })
  run('01-normalization.ts', { pipeline: 'split', env, cwd, timeout: 120_000 })
}
