import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Runner } from '../../src/engine/runner.js'
import { createExchange } from '../../src/exchange.js'
import type { Envelope, GlobalContext, Pipeline, Tool } from '../../src/types.js'
import { registry } from '../../src/uri.js'

const sourceItems: Array<Envelope<unknown>> = []

registry.registerSource('layout-source', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const env of sourceItems) yield env
  },
}))

registry.registerTarget('layout-target', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write(_ex, ctx) {
    await writeFile(join(ctx.run.artifactsDir, 'target-output.txt'), 'target ok', 'utf8')
  },
  async close() {},
}))

const defaultRetry = { max: 0, backoffMs: 0, strategy: 'fixed' as const }

/** Writes an intermediate output to the run artifacts directory the engine creates. */
const artifactTool: Tool<unknown, unknown> = {
  name: 'artifact-writer',
  version: '1.0.0',
  description: 'Writes an intermediate output under the run artifacts directory.',
  invoke: async (env, ctx) => {
    await writeFile(join(ctx.run.artifactsDir, 'analysis.json'), '{"ok":true}', 'utf8')
    return env
  },
}

const MULTILINE_MESSAGE = 'first line\r\nsecond line\tindented'

/** Logs a message with CR, LF and TAB plus a meta object, like a real tool would. */
const loggingTool: Tool<unknown, unknown> = {
  name: 'log-writer',
  version: '1.0.0',
  description: 'Writes one multi-line log line with meta through the run logger.',
  invoke: async (env, ctx) => {
    ctx.run.logger.info(MULTILINE_MESSAGE, { key: 'value', n: 2 })
    ctx.run.logger.warn('plain warning line')
    return env
  },
}

/** One line of `formatLogLine`: ISO-8601 UTC ms timestamp, level tag, then the message. */
const FORMAT_LOG_LINE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[(?:DEBUG|INFO|WARN|ERROR)\] /

let projectRoot: string

function context(): GlobalContext {
  return {
    project: { name: 'run-dir-contract', root: projectRoot },
    defaults: {
      retry: defaultRetry,
      onError: 'fail-run' as const,
      concurrency: 1,
    },
    settings: {},
    env: {},
  }
}

function pipeline(): Pipeline {
  return {
    id: 'run-dir-contract',
    retry: defaultRetry,
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'layout-source://in' } },
      { type: 'tool', config: { name: artifactTool.name, tool: artifactTool } },
      { type: 'tool', config: { name: loggingTool.name, tool: loggingTool } },
      { type: 'target', config: { uri: 'layout-target://out' } },
    ],
  }
}

function runDir(runId: string): string {
  return join(projectRoot, '.mt', 'runs', runId)
}

function splitLogLines(content: string): string[] {
  return content.split('\n').filter((line) => line.length > 0)
}

/** Read the step log whose file name has the given step prefix, once it appears. */
async function readStepLog(runId: string, stepPrefix: string): Promise<string> {
  const logsDir = join(runDir(runId), 'logs')
  let content = ''
  await vi.waitFor(async () => {
    const files = await readdir(logsDir)
    const file = files.find((name) => name.startsWith(stepPrefix))
    expect(file).toBeDefined()
    content = await readFile(join(logsDir, file as string), 'utf8')
  })
  return content
}

describe('run-dir contract (UC052 artifacts, UC053 per-step logs)', () => {
  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'mt-run-dir-'))
    sourceItems.length = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates the artifacts directory and keeps tool and target outputs there', async () => {
    sourceItems.push(createExchange('a', { id: 'ex-artifact' }))

    const runner = new Runner(pipeline(), context())
    const runContext = await runner.start()
    const runId = runner.getRunId()

    expect(runId).not.toBeNull()
    expect(runContext.artifactsDir).toBe(join(runDir(runId as string), 'artifacts'))
    expect((await readdir(runContext.artifactsDir)).sort()).toEqual([
      'analysis.json',
      'target-output.txt',
    ])
    expect(await readFile(join(runContext.artifactsDir, 'analysis.json'), 'utf8')).toBe(
      '{"ok":true}',
    )
    expect(await readFile(join(runContext.artifactsDir, 'target-output.txt'), 'utf8')).toBe(
      'target ok',
    )
  })

  it('writes one formatLogLine line per call, with CR/LF/TAB escaped, into logs/<stepId>.log', async () => {
    sourceItems.push(createExchange('a', { id: 'ex-log-line' }))
    const consoleInfo = vi.spyOn(console, 'log').mockImplementation(() => {})
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const runner = new Runner(pipeline(), context())
    await runner.start()
    const runId = runner.getRunId() as string

    const content = await readStepLog(runId, 'tool-log-writer-')
    const lines = splitLogLines(content)

    // Each logger call is one physical line: a raw CR/LF/TAB never splits a line.
    const callLines = lines.filter(
      (line) => line.includes('first line') || line.includes('plain warning line'),
    )
    expect(callLines).toHaveLength(2)
    expect(content).not.toContain('\r')
    expect(content).not.toContain('\t')

    for (const line of lines) {
      expect(line).toMatch(FORMAT_LOG_LINE)
      expect(line).not.toContain('\r')
      expect(line).not.toContain('\t')
    }

    const multilineLine = lines.find((line) => line.includes('first line'))
    expect(multilineLine).toBeDefined()
    expect(multilineLine).toContain('[INFO]')
    // CRLF folds into a single `\n`, TAB becomes `\t`, and meta stays compact JSON.
    expect(multilineLine).toContain('first line\\nsecond line\\tindented {"key":"value","n":2}')

    const warnLine = lines.find((line) => line.includes('plain warning line'))
    expect(warnLine).toBeDefined()
    expect(warnLine).toContain('[WARN]')
    // Empty meta is omitted entirely ({@link formatLogLine}).
    expect(warnLine).not.toContain('{')

    // The console copy carries the same escaped message and the same line shape.
    const consoleLine = consoleInfo.mock.calls
      .map((call) => call[0])
      .find((line): line is string => typeof line === 'string' && line.includes('first line'))
    expect(consoleLine).toBeDefined()
    expect(consoleLine as string).toMatch(FORMAT_LOG_LINE)
    expect(consoleLine as string).toContain('first line\\nsecond line\\tindented')
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringMatching(/\[WARN\] plain warning line/))
  })

  it('writes a logs/<stepId>.log file for every step of the run', async () => {
    sourceItems.push(createExchange('a', { id: 'ex-step-logs' }))

    const runner = new Runner(pipeline(), context())
    await runner.start()
    const runId = runner.getRunId() as string
    const logsDir = join(runDir(runId), 'logs')

    await vi.waitFor(async () => {
      expect((await readdir(logsDir)).sort()).toEqual([
        'source-source-1.log',
        'target-target-4.log',
        'tool-artifact-writer-2.log',
        'tool-log-writer-3.log',
      ])
    })

    for (const file of await readdir(logsDir)) {
      const lines = splitLogLines(await readFile(join(logsDir, file), 'utf8'))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) expect(line).toMatch(FORMAT_LOG_LINE)
    }
  })
})
