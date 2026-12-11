import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '@mt/waypoint'
import { type BackendHandle, startBackend } from '@mt/webui/standalone'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resumeCommand } from '../../src/commands/resume.js'
import { runCommand } from '../../src/commands/run.js'
import { remoteStatePath, waitForStateFile } from './run.remote-wait.js'

const projectId = 'cli-remote-run'

/** Full-suite load stretches a remote run; the budget absorbs the wait for its states. */
const REMOTE_WAIT_BUDGET_MS = 45_000

/**
 * Pipeline fixture. The `gated` mode holds its tool until the test opens the gate file,
 * so the remote run stays alive and pausable while the test inspects its states.
 */
function pipelineModule(
  id: string,
  mode: 'success' | 'failed' | 'gated',
  gatePath: string,
): string {
  const invoke =
    mode === 'failed'
      ? "throw new Error('remote boom')"
      : mode === 'gated'
        ? `await waitForGate(${JSON.stringify(gatePath)}); return ex`
        : 'await new Promise((resolve) => setTimeout(resolve, 10)); return ex'
  const count = mode === 'gated' ? 1 : 2
  return `import { existsSync } from 'node:fs'

// The sync output scope finds the target file by scanning the pipeline source for
// a .to("...") call, so the fixture keeps that call in the module source.
const outputMarker = '.to("jsonl://./${id}.jsonl")'
void outputMarker

async function waitForGate(path) {
  while (!existsSync(path)) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const tool = {
  name: 'fixture-tool',
  version: '1.0.0',
  async invoke(ex) {
    ${invoke}
  },
}
export default {
  id: '${id}',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'range://1..${count}' } },
    { type: 'tool', config: { name: tool.name, version: tool.version, tool, concurrency: '1' } },
    { type: 'target', config: { uri: 'jsonl://./${id}.jsonl' } },
  ],
}
`
}

async function writeProject(root: string, url: string, gatePath: string): Promise<void> {
  await mkdir(join(root, 'pipelines'), { recursive: true })
  await writeFile(
    join(root, 'mt.json'),
    `${JSON.stringify(
      {
        project: { name: 'cli-remote-run' },
        pipelines: ['./pipelines/success.mjs'],
        remote: { url, projectId },
      },
      null,
      2,
    )}\n`,
  )
  await writeFile(
    join(root, 'pipelines', 'success.mjs'),
    pipelineModule('remote-success', 'success', gatePath),
  )
  await writeFile(
    join(root, 'pipelines', 'failed.mjs'),
    pipelineModule('remote-failed', 'failed', gatePath),
  )
  await writeFile(
    join(root, 'pipelines', 'gated.mjs'),
    pipelineModule('remote-gated', 'gated', gatePath),
  )
}

function outputText(): string {
  return [
    ...vi.mocked(console.log).mock.calls,
    ...vi.mocked(console.warn).mock.calls,
    ...vi.mocked(console.error).mock.calls,
  ]
    .flat()
    .map((line) => String(line))
    .join('\n')
}

function clearOutput(): void {
  vi.mocked(console.log).mockClear()
  vi.mocked(console.warn).mockClear()
  vi.mocked(console.error).mockClear()
}

async function waitForRunId(timeoutMs = REMOTE_WAIT_BUDGET_MS): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const match = /Remote run started: ([A-Za-z0-9-]+)/.exec(outputText())
    if (match?.[1] !== undefined) return match[1]
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('Timed out waiting for remote run id')
}

async function waitForState(runId: string, wanted: string): Promise<void> {
  await waitForStateFile(
    remoteStatePath(remoteRoot, projectId, runId),
    wanted,
    REMOTE_WAIT_BUDGET_MS,
  )
}

let local: string
let remoteRoot: string
let control: string
let gatePath: string
let server: BackendHandle
let originalCwd: string
let gatedRunId: string | undefined
const previousArtifactInterval = process.env.MT_REMOTE_ARTIFACT_INTERVAL_MS
const previousServeToken = process.env.MT_SERVE_TOKEN

beforeAll(async () => {
  // The host's MT_SERVE_TOKEN would make startBackend require a bearer token, which the
  // direct /api/runs/<id>/pause fetches below do not send.
  Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
  originalCwd = process.cwd()
  local = await mkdtemp(join(tmpdir(), 'mt-cli-remote-local-'))
  remoteRoot = await mkdtemp(join(tmpdir(), 'mt-cli-remote-server-'))
  control = await mkdtemp(join(tmpdir(), 'mt-cli-remote-gate-'))
  gatePath = join(control, 'release.gate')
  server = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: remoteRoot,
  })
  await writeProject(local, server.url, gatePath)
  process.env.MT_REMOTE_ARTIFACT_INTERVAL_MS = '50'
  process.chdir(local)
})

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  clearOutput()
  await rm(gatePath, { force: true })
})

afterEach(async () => {
  // Release a run that is still gated so it can finish and free the project slot.
  await writeFile(gatePath, 'release')
  if (gatedRunId !== undefined) {
    await waitForState(gatedRunId, 'done')
    gatedRunId = undefined
  }
  vi.restoreAllMocks()
})

afterAll(async () => {
  process.chdir(originalCwd)
  if (previousServeToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
  else process.env.MT_SERVE_TOKEN = previousServeToken
  if (previousArtifactInterval === undefined) {
    Reflect.deleteProperty(process.env, 'MT_REMOTE_ARTIFACT_INTERVAL_MS')
  } else {
    process.env.MT_REMOTE_ARTIFACT_INTERVAL_MS = previousArtifactInterval
  }
  await server.close()
  await rm(local, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  await rm(remoteRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  await rm(control, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('mt run --remote (T204)', { timeout: 180_000 }, () => {
  it('pushes, starts, streams SSE and pulls run artifacts back', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${String(code)}`)
    })
    await runCommand(['pipelines/success.mjs', '--remote', server.url])

    const text = outputText()
    expect(text).toContain('Remote run complete')
    expect(text).toContain('Resume: mt resume ')
    expect(text).toContain(`--remote ${server.url}`)
    const runId = await waitForRunId()
    expect(exit).not.toHaveBeenCalled()

    const localState = JSON.parse(
      await readFile(join(local, '.mt', 'runs', runId, 'state.json'), 'utf8'),
    ) as { state: string }
    expect(localState.state).toBe('done')
    const output = await readFile(join(local, 'remote-success.jsonl'), 'utf8')
    expect(output).toContain('"value":1')
    expect(output).toContain('"value":2')
  })

  it('exits 1 when the remote run fails', async () => {
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${String(code)}`)
    })
    await expect(runCommand(['pipelines/failed.mjs', '--remote', server.url])).rejects.toThrow(
      'EXIT 1',
    )
    expect(outputText()).toContain('Remote run failed: remote boom')
  })

  it('pauses remotely and resume --remote re-attaches to finish', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${String(code)}`)
    })
    const running = runCommand(['pipelines/gated.mjs', '--remote', server.url])
    const runId = await waitForRunId()
    gatedRunId = runId
    await waitForState(runId, 'running')

    const paused = await fetch(`${server.url}/api/runs/${runId}/pause`, { method: 'POST' })
    expect(paused.status).toBe(200)
    await running
    await waitForState(runId, 'paused')

    // Force a replay from offset 0: the historical `paused` event must not be
    // mistaken for a second pause after the resume request.
    await rm(join(local, '.mt', 'runs', runId), {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    })

    const resuming = resumeCommand([runId, '--remote', server.url])
    await waitForState(runId, 'running')
    await writeFile(gatePath, 'release')
    await resuming
    await waitForState(runId, 'done')
    expect(exit).not.toHaveBeenCalled()
    const state = JSON.parse(
      await readFile(join(local, '.mt', 'runs', runId, 'state.json'), 'utf8'),
    ) as { state: string }
    expect(state.state).toBe('done')
  })

  it('turns the first Ctrl+C into a remote pause', async () => {
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${String(code)}`)
    })
    const running = runCommand(['pipelines/gated.mjs', '--remote', server.url])
    const runId = await waitForRunId()
    gatedRunId = runId
    await waitForState(runId, 'running')

    const listeners = process.listeners('SIGINT')
    const listener = listeners.at(-1)
    if (!listener) throw new Error('SIGINT listener missing')
    await expect(listener('SIGINT')).rejects.toThrow('EXIT 0')
    expect(outputText()).not.toContain('Remote pause failed')
    await running
    expect(outputText()).toContain('[WARN] Remote run paused')
    await waitForState(runId, 'paused')
    process.removeListener('SIGINT', listener)
    await writeFile(gatePath, 'release')
  })
})
