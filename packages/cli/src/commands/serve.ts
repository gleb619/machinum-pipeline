import { type ChildProcess, spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { annotate, atomicWriteFile, useCase } from '@mt/core'
import { HEALTH_POLL_INTERVAL_MS, HEALTH_TIMEOUT_MS, LOG_TAIL_LINES } from '../constants.js'

interface ServeOptions {
  port: number
  host: string
  detach: boolean
  router: boolean
  /** Environment variable name or secret ref (`env:`, `vlt:`, `keepass:`, `secrets:`), never plaintext. */
  tokenRef?: string
}

function parseArgs(args: string[]): ServeOptions {
  const options: ServeOptions = { port: 3000, host: 'localhost', detach: false, router: true }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && i + 1 < args.length) {
      options.port = Number.parseInt(args[i + 1] as string, 10)
      i++
    } else if (args[i] === '--host' && i + 1 < args.length) {
      options.host = args[i + 1] as string
      i++
    } else if (args[i] === '--token-ref' && i + 1 < args.length) {
      options.tokenRef = args[i + 1] as string
      i++
    } else if (args[i] === '-d' || args[i] === '--detach') {
      options.detach = true
    } else if (args[i] === '--no-router') {
      options.router = false
    }
  }
  return options
}

/** Directory with the built admin UI (npm package `dist/ui`, or the monorepo components build). */
function findUiDir(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    process.env.MT_UI_DIR,
    join(here, '..', '..', 'ui'), // mt package: dist/cli/commands -> dist/ui
    join(here, '..', '..', '..', 'components', 'dist'), // monorepo: packages/cli/dist/commands
  ]
  return candidates.find((c): c is string => !!c && existsSync(join(c, 'index.html')))
}

/** A wildcard bind has no dialable address of its own; loopback reaches the same listener. */
function healthUrl(host: string, port: number): string {
  const loopbackHost = host === 'localhost' || host === '0.0.0.0' ? '127.0.0.1' : host
  const dialHost = loopbackHost === '::' ? '[::1]' : loopbackHost
  return `http://${dialHost}:${port}/api/health`
}

function trackExit(child: ChildProcess): () => boolean {
  let exited = false
  child.once('exit', () => {
    exited = true
  })
  return () => exited
}

/** `--port 0` picks a free port in the child; its "Backend listening on" line reveals it. */
async function listeningPort(logPath: string, offset: number): Promise<number | undefined> {
  try {
    const text = (await readFile(logPath)).subarray(offset).toString('utf8')
    const port = [...text.matchAll(/Backend listening on https?:\/\/\S+:(\d+)/g)].at(-1)?.[1]
    return port === undefined ? undefined : Number.parseInt(port, 10)
  } catch {
    return undefined
  }
}

async function waitForHealth(
  resolveUrl: () => Promise<string | undefined>,
  hasExited: () => boolean,
): Promise<boolean> {
  const deadline = Date.now() + HEALTH_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (hasExited()) return false
    const url = await resolveUrl()
    if (url !== undefined) {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) }).catch(
        () => undefined,
      )
      if (response?.ok) return true
    }
    await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_INTERVAL_MS))
  }
  return false
}

async function logTail(path: string): Promise<string> {
  try {
    const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean)
    return lines.slice(-LOG_TAIL_LINES).join('\n')
  } catch {
    return ''
  }
}

async function detachServe(options: ServeOptions): Promise<void> {
  const backendDir = join(process.cwd(), '.mt', 'backend')
  await mkdir(backendDir, { recursive: true })
  const logPath = join(backendDir, 'server.log')
  const logStream = createWriteStream(logPath, { flags: 'a' })
  await new Promise<void>((r) => logStream.once('open', () => r()))
  const logOffset = (await stat(logPath)).size

  // Re-run this same program in the foreground. Compiled Bun binary: execPath is the binary itself
  // (argv[1] is a virtual /$bunfs path); otherwise execPath is node/bun and argv[1] the script.
  const compiled = process.argv[1]?.startsWith('/$bunfs') === true
  const entry = compiled ? [] : [process.argv[1] as string]
  const forwarded = ['serve', '--port', String(options.port), '--host', options.host]
  if (!options.router) forwarded.push('--no-router')
  // Forward the ref, never a resolved token: argv is visible in the process list.
  if (options.tokenRef) forwarded.push('--token-ref', options.tokenRef)
  const child = spawn(process.execPath, [...entry, ...forwarded], {
    detached: true,
    stdio: ['ignore', logStream, logStream],
    env: process.env,
  })
  const hasExited = trackExit(child)
  const spawnError = await new Promise<Error | undefined>((resolve) => {
    child.once('spawn', () => resolve(undefined))
    child.once('error', (error) => resolve(error))
  })
  const resolveUrl = async (): Promise<string | undefined> => {
    if (options.port !== 0) return healthUrl(options.host, options.port)
    const port = await listeningPort(logPath, logOffset)
    return port === undefined ? undefined : healthUrl(options.host, port)
  }
  const healthy = spawnError === undefined && (await waitForHealth(resolveUrl, hasExited))

  if (!healthy) {
    child.kill()
    child.unref()
    logStream.end()
    const tail = await logTail(logPath)
    console.error(
      spawnError === undefined
        ? `Backend did not answer /api/health within ${HEALTH_TIMEOUT_MS / 1_000}s; see ${logPath}`
        : `Backend failed to start: ${spawnError.message}`,
    )
    if (tail !== '') console.error(tail)
    process.exitCode = 1
    return
  }

  await atomicWriteFile(join(backendDir, 'pid'), String(child.pid ?? 0))
  child.unref()

  console.log(`Backend PID ${child.pid ?? 0}, logs at .mt/backend/server.log`)
}

annotate(
  detachServe,
  useCase('UC027', {
    name: 'Start backend detached',
    description: 'Run the backend as a background process with logs under .mt.',
  }),
)

export async function serveCommand(args: string[]): Promise<void> {
  const options = parseArgs(args)

  if (options.detach) {
    await detachServe(options)
    return
  }

  // Lazy: pulls h3 (+ better-sqlite3 under Node / bun:sqlite under Bun) only when serving.
  const { resolveServeTokenRef, startBackend } = await import('@mt/webui/standalone')
  const uiDir = findUiDir()
  const token = options.tokenRef ? await resolveServeTokenRef(options.tokenRef) : undefined
  const handle = await startBackend({
    port: options.port,
    host: options.host,
    uiDir,
    router: options.router,
    token,
  })
  console.log(`Backend listening on ${handle.url}`)

  const shutdown = (): void => {
    handle.close().finally(() => process.exit(0))
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

annotate(
  serveCommand,
  useCase('UC026', {
    name: 'Start backend in-process',
    description: 'Run the CLI with the backend bundled for the live UI.',
  }),
)
