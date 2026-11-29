import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface ScriptSummary {
  name: string
  command: string
}

interface ScriptLineBody {
  seq: number
  stream: 'stdout' | 'stderr'
  text: string
  at: string
}

interface ScriptBody {
  id: string
  name: string
  command: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  exitCode: number | null
  startedAt: string
  endedAt?: string
  lines: ScriptLineBody[]
  nextSince: number
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const PACKAGE_JSON = `${JSON.stringify(
  {
    name: 'scripts-fixture',
    private: true,
    scripts: {
      echo: 'echo hello',
      multi: "node -e \"console.log('one');console.log('two')\"",
      sleep: 'node -e "setTimeout(() => {}, 1500)"',
    },
  },
  null,
  2,
)}\n`

async function startProject(files: Record<string, string>): Promise<{
  root: string
  handle: BackendHandle
}> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-scripts-'))
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, handle }
}

function postRun(handle: BackendHandle, name: string): Promise<Response> {
  return fetch(`${handle.url}/api/scripts/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

async function readRun(handle: BackendHandle, id: string, since = 0): Promise<ScriptBody> {
  const response = await fetch(`${handle.url}/api/scripts/${id}?since=${since}`)
  expect(response.status).toBe(200)
  return (await response.json()) as ScriptBody
}

async function waitForStatus(
  handle: BackendHandle,
  id: string,
  status: ScriptBody['status'],
): Promise<ScriptBody> {
  let body: ScriptBody | undefined
  await vi.waitFor(
    async () => {
      body = await readRun(handle, id)
      expect(body.status).toBe(status)
    },
    { timeout: 20_000 },
  )
  if (body === undefined) throw new Error(`script ${id} never reached ${status}`)
  return body
}

describe('scripts API', { timeout: 30_000 }, () => {
  it('lists package.json scripts in declaration order', async () => {
    const { handle } = await startProject({ 'package.json': PACKAGE_JSON })
    const response = await fetch(`${handle.url}/api/scripts`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { scripts: ScriptSummary[] }

    expect(body.scripts.map((script) => script.name)).toEqual(['echo', 'multi', 'sleep'])
    expect(body.scripts[0]).toEqual({ name: 'echo', command: 'echo hello' })
    expect(body.scripts[1]?.command).toContain('console.log')
  })

  it('returns an empty list when package.json is missing or malformed', async () => {
    const missing = await startProject({ 'mt.json': JSON.stringify({ project: { name: 'x' } }) })
    const empty = await fetch(`${missing.handle.url}/api/scripts`)
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ scripts: [] })

    const broken = await startProject({ 'package.json': '{ not json' })
    const invalid = await fetch(`${broken.handle.url}/api/scripts`)
    expect(invalid.status).toBe(200)
    expect(await invalid.json()).toEqual({ scripts: [] })
  })

  it('runs a script and streams its terminal output', async () => {
    const { handle } = await startProject({ 'package.json': PACKAGE_JSON })
    const response = await postRun(handle, 'echo')
    expect(response.status).toBe(200)
    const started = (await response.json()) as ScriptBody

    expect(started.id).toMatch(/^s[0-9a-z]+$/)
    expect(started.name).toBe('echo')
    expect(started.command).toBe('pnpm run echo')

    const done = await waitForStatus(handle, started.id, 'done')
    expect(done.exitCode).toBe(0)
    expect(done.endedAt).toBeDefined()
    expect(done.lines.map((line) => line.text).join('\n')).toContain('hello')
    for (const line of done.lines) {
      expect(line.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    }
  })

  it('returns only lines newer than the since cursor', async () => {
    const { handle } = await startProject({ 'package.json': PACKAGE_JSON })
    const response = await postRun(handle, 'multi')
    expect(response.status).toBe(200)
    const started = (await response.json()) as ScriptBody
    const done = await waitForStatus(handle, started.id, 'done')

    const texts = done.lines.map((line) => line.text)
    expect(texts).toContain('one')
    expect(texts).toContain('two')

    const first = done.lines.find((line) => line.text === 'one')
    expect(first).toBeDefined()
    if (first === undefined) throw new Error('missing first line')

    const after = await readRun(handle, started.id, first.seq)
    expect(after.lines.every((line) => line.seq > first.seq)).toBe(true)
    expect(after.lines.map((line) => line.text)).toContain('two')
    expect(after.lines.map((line) => line.text)).not.toContain('one')
    expect(after.nextSince).toBeGreaterThanOrEqual(done.nextSince)
  })

  it('refuses a duplicate running script with 409 and stops it', async () => {
    const { handle } = await startProject({ 'package.json': PACKAGE_JSON })
    const started = (await (await postRun(handle, 'sleep')).json()) as ScriptBody
    expect(started.status).toBe('running')

    const duplicate = await postRun(handle, 'sleep')
    expect(duplicate.status).toBe(409)

    const stop = await fetch(`${handle.url}/api/scripts/${started.id}/stop`, { method: 'POST' })
    expect(stop.status).toBe(200)
    const stopped = (await stop.json()) as ScriptBody
    expect(stopped.status).toBe('stopped')

    const read = await readRun(handle, started.id)
    expect(read.status).toBe('stopped')
  })

  it('returns 404 for unknown script run ids', async () => {
    const { handle } = await startProject({ 'package.json': PACKAGE_JSON })
    const read = await fetch(`${handle.url}/api/scripts/nope`)
    expect(read.status).toBe(404)

    const stop = await fetch(`${handle.url}/api/scripts/nope/stop`, { method: 'POST' })
    expect(stop.status).toBe(404)

    const missingName = await fetch(`${handle.url}/api/scripts/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(missingName.status).toBe(400)
  })
})
