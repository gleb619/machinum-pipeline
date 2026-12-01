import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { type BackendHandle, startBackend } from '@mt/webui/standalone'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SAMPLE_DIR = resolve(import.meta.dirname, '..')
const MT_BIN = join(SAMPLE_DIR, 'node_modules', '.bin', 'mt')
const PIPELINE = join(SAMPLE_DIR, 'pipelines', 'search-index.ts')

interface SearchResponse {
  degraded: boolean
  index: { version: number; docCount: number }
  results: Array<{ id: string; title: string; source: { kind: string; ref: string } }>
}

/** The slice of `fetch`'s response this suite needs, typed locally so it does not depend
 * on the DOM lib or on Node's undici globals being resolvable. */
interface FetchResponse {
  status: number
  json(): Promise<unknown>
}

async function request(url: string): Promise<FetchResponse> {
  return (await fetch(url)) as FetchResponse
}

const roots: string[] = []
const backends: BackendHandle[] = []

afterEach(async () => {
  for (const backend of backends.splice(0)) await backend.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

/** A throwaway project root inside the sample, so the fixture copy is disposable. */
async function project(): Promise<string> {
  const root = await mkdtemp(join(SAMPLE_DIR, 'tmp-search-'))
  roots.push(root)
  await writeFile(
    join(root, 'mt.json'),
    `${JSON.stringify({ project: { name: 'sample-search-index' } }, null, 2)}\n`,
    'utf-8',
  )
  await cp(join(SAMPLE_DIR, 'data'), join(root, 'data'), { recursive: true })
  return root
}

/** Run the index pipeline against `root`; relative URIs resolve inside it. */
function buildIndex(root: string): string {
  return execFileSync(MT_BIN, ['run', PIPELINE], {
    cwd: root,
    encoding: 'utf-8',
    stdio: 'pipe',
    // Hermetic home + vault: `MT_HOME` ignores `~/.mt/vault.json` and `MT_VAULT` ignores
    // ancestor `<repo>/.mt/vault.json` (which may hold a legacy plaintext apiKey).
    env: {
      ...process.env,
      NODE_OPTIONS: '--import tsx',
      MT_HOME: join(root, '.mt-home'),
      MT_VAULT: join(root, 'vault.absent.json'),
    },
    timeout: 60_000,
  })
}

async function backendFor(root: string): Promise<string> {
  // The sample answers unauthenticated requests; a developer's ambient serve token must not 401 it.
  vi.stubEnv('MT_SERVE_TOKEN', '')
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  backends.push(handle)
  return handle.url
}

describe('search-index sample', () => {
  it('writes a versioned index with every fixture chapter', async () => {
    const root = await project()
    buildIndex(root)

    const index = JSON.parse(
      await readFile(join(root, '.mt', 'index', 'search.json'), 'utf-8'),
    ) as {
      version: number
      documents: Array<{ id: string; title: string }>
      terms: Record<string, unknown>
      meta: { docCount: number }
    }

    expect(index.version).toBe(1)
    expect(index.meta.docCount).toBe(3)
    expect(index.documents.map((doc) => doc.id)).toEqual(['chapter-1', 'chapter-2', 'chapter-3'])
    expect(index.terms.beginning).toBeDefined()
  })

  it('is queried through GET /api/search, including a fuzzy typo', async () => {
    const root = await project()
    buildIndex(root)
    const url = await backendFor(root)

    const hit = (await (await request(`${url}/api/search?q=beginning`)).json()) as SearchResponse
    expect(hit.index).toMatchObject({ version: 1, docCount: 3 })
    expect(hit.results[0]?.id).toBe('chapter-1')
    expect(hit.results[0]?.source).toMatchObject({ kind: 'jsonl', ref: 'data/chapters.jsonl' })
    expect(hit.degraded).toBe(false)

    const typo = (await (await request(`${url}/api/search?q=begining`)).json()) as SearchResponse
    expect(typo.results.map((entry) => entry.id)).toContain('chapter-1')
  })

  it('serves recent documents for an empty query and 404 before the rebuild', async () => {
    const root = await project()
    const url = await backendFor(root)
    expect((await request(`${url}/api/search?q=salt`)).status).toBe(404)

    buildIndex(root)
    const recent = (await (
      await request(`${url}/api/search?recent=1&limit=2`)
    ).json()) as SearchResponse
    expect(recent.results.map((entry) => entry.id)).toEqual(['chapter-3', 'chapter-2'])
  })
})
