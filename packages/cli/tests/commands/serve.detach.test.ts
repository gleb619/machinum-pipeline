import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { type Server, type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const cliEntry = join(here, '..', '..', 'src', 'index.ts')
const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href
const HOST = '127.0.0.1'

interface DetachResult {
  code: number | null
  stdout: string
  stderr: string
}

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
  cleanups.length = 0
})

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

async function occupyPort(): Promise<number> {
  const server = createServer()
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, HOST, () => resolve()))
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy()
    await closeServer(server)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return address.port
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, HOST, () => resolve()))
  const address = server.address()
  await closeServer(server)
  if (address === null || typeof address === 'string') throw new Error('no TCP address')
  return address.port
}

function runDetach(cwd: string, port: number): Promise<DetachResult> {
  const nodeOptions = [process.env.NODE_OPTIONS, `--import=${tsxLoader}`].filter(Boolean).join(' ')
  const env = { ...process.env, NODE_OPTIONS: nodeOptions, MT_SERVE_TOKEN: undefined }
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [cliEntry, 'serve', '--detach', '--no-router', '--host', HOST, '--port', String(port)],
      { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`detach run timed out\nstdout: ${stdout}\nstderr: ${stderr}`))
    }, 40_000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

function killPid(pid: number): void {
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    // already gone
  }
}

describe('mt serve --detach verifies the child (T604)', () => {
  it('exits 1 with the child log tail and no pid file when the port is busy', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'mt-serve-detach-busy-'))
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    const port = await occupyPort()

    const result = await runDetach(cwd, port)

    expect(result.code).toBe(1)
    expect(result.stderr).toContain('EADDRINUSE')
    expect(result.stderr).toContain('server.log')
    await expect(stat(join(cwd, '.mt', 'backend', 'pid'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  }, 60_000)

  it('writes the pid file and answers /api/health before reporting success', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'mt-serve-detach-ok-'))
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    const port = await freePort()

    const result = await runDetach(cwd, port)

    expect(result.code).toBe(0)
    const pid = Number.parseInt(/Backend PID (\d+)/.exec(result.stdout)?.[1] ?? '', 10)
    expect(pid).toBeGreaterThan(0)
    cleanups.push(() => killPid(pid))

    const pidFile = await readFile(join(cwd, '.mt', 'backend', 'pid'), 'utf8')
    expect(Number.parseInt(pidFile, 10)).toBe(pid)

    const response = await fetch(`http://${HOST}:${port}/api/health`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'ok' })
  }, 60_000)

  it('probes the port the child picks for --port 0', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'mt-serve-detach-free-'))
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))

    const result = await runDetach(cwd, 0)

    expect(result.code).toBe(0)
    const pid = Number.parseInt(/Backend PID (\d+)/.exec(result.stdout)?.[1] ?? '', 10)
    expect(pid).toBeGreaterThan(0)
    cleanups.push(() => killPid(pid))

    const log = await readFile(join(cwd, '.mt', 'backend', 'server.log'), 'utf8')
    const port = Number.parseInt(
      /Backend listening on https?:\/\/\S+:(\d+)/.exec(log)?.[1] ?? '',
      10,
    )
    expect(port).toBeGreaterThan(0)

    const response = await fetch(`http://${HOST}:${port}/api/health`)
    expect(response.status).toBe(200)
  }, 60_000)
})
