import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { type Server, createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../server/standalone.js'

const REQUEST_TIMEOUT_MS = 15_000
const CHILD_EXIT_TIMEOUT_MS = 15_000

async function until(
  label: string,
  cond: () => Promise<boolean>,
  timeoutMs = 45_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    if (await cond()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), timeoutMs)
  })
  try {
    return await Promise.race([promise, deadline])
  } finally {
    clearTimeout(timer)
  }
}

describe('cross-process ingest registration', { timeout: 90_000 }, () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1' })
  })

  afterAll(async () => {
    await handle.close()
  })

  it('registers a loopback target and forwards POST bodies to it', async () => {
    const received: string[] = []
    const target: Server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        received.push(Buffer.concat(chunks).toString('utf8'))
        res.writeHead(202, { 'Content-Type': 'application/json', 'Retry-After': '3' })
        res.end(JSON.stringify({ accepted: true }))
      })
    })
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', () => resolve()))
    const targetPort = (target.address() as { port: number }).port

    try {
      const registered = await fetch(`${handle.url}/api/ingest/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: '/remote-ingest',
          runId: 'run-1',
          targetUrl: `http://127.0.0.1:${targetPort}/forwarded`,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      expect(registered.status).toBe(200)

      const forwarded = await fetch(`${handle.url}/remote-ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 7 }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      expect(forwarded.status).toBe(202)
      expect(forwarded.headers.get('retry-after')).toBe('3')
      expect(await forwarded.json()).toEqual({ accepted: true })
      expect(received).toEqual([JSON.stringify({ id: 7 })])

      const removed = await fetch(`${handle.url}/api/ingest/register`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '/remote-ingest' }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      expect(await removed.json()).toEqual({ removed: true })
      expect(
        (
          await fetch(`${handle.url}/remote-ingest`, {
            method: 'POST',
            body: '{}',
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          })
        ).status,
      ).toBe(404)
    } finally {
      await new Promise<void>((resolve) => target.close(() => resolve()))
    }
  })

  it('rejects non-loopback forward targets', async () => {
    const response = await fetch(`${handle.url}/api/ingest/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: '/remote-ingest',
        runId: 'run-2',
        targetUrl: 'http://example.com/ingest',
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    expect(response.status).toBe(400)
  })

  it('forwards to a spawned child source in MT_INGEST_PARENT mode', async () => {
    const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ingest-child.ts')
    const child = spawn(process.execPath, ['--import', 'tsx', fixture], {
      env: {
        ...process.env,
        MT_INGEST_PARENT: handle.url,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    // Attached at spawn: an `exit` listener added after the event fired never runs.
    const childExited = once(child, 'close')

    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })

    try {
      let posted = false
      await until('the child to register its ingest path', async () => {
        if (posted) return true
        const response = await fetch(`${handle.url}/ingest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 42 }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (response.status === 200) posted = true
        return posted
      })

      await until('the child to print the delivered item', async () => stdout.includes('ITEM'))
      expect(stdout).toContain('ITEM {"id":42}')
      expect(stderr.trim()).toBe('')
      await withTimeout(childExited, CHILD_EXIT_TIMEOUT_MS, 'the child process to exit')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message}\nchild stdout:\n${stdout}\nchild stderr:\n${stderr}`, {
        cause: error,
      })
    } finally {
      if (child.exitCode === null) child.kill()
    }
  })
})
