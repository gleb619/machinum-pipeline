import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createRouter, defineEventHandler, toNodeListener } from 'h3'
import { afterEach, describe, expect, it } from 'vitest'
import runToolRoute from '../../server/routes/api/tools/run.js'

/**
 * `POST /api/tools/run` is mounted here on a minimal h3 app: the production dev server routes
 * `server/routes/api/**` through Nitro, and `standalone.ts` (out of this change's scope) still
 * needs the explicit mount for the packed binary.
 */
const MODULE = `const source = {
  uri: 'mem://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'x', meta: {} }
  },
}

const target = {
  uri: 'mem://out',
  async open() {},
  async write() {},
  async close() {},
}

const upper = {
  name: 'upper',
  version: '1.0.0',
  description: 'Uppercases the item',
  async invoke(ex, ctx) {
    ctx.run.logger.info('upper invoked', { id: ex.id })
    const current = ex.variables.find((v) => v.name === 'item' && v.qualifier === 'new')
    const item = String(current?.value).toUpperCase()
    const variables = ex.variables.map((variable) =>
      variable.name === 'item' ? { ...variable, value: item } : variable,
    )
    return { ...ex, item, variables, meta: { touched: true } }
  },
}

const boom = {
  name: 'boom',
  version: '1.0.0',
  description: 'Always fails',
  async invoke() {
    throw new Error('kaboom')
  },
}

export const toolsPipeline = {
  id: 'tools-pipeline',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'tool', config: { name: 'upper', tool: upper } },
    { type: 'target', config: { uri: 'mem://out', instance: target } },
  ],
}

export const failingPipeline = {
  id: 'failing-pipeline',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mem://in', instance: source } },
    { type: 'tool', config: { name: 'boom', tool: boom } },
    { type: 'target', config: { uri: 'mem://out', instance: target } },
  ],
}
`

interface RouteServer {
  url: string
  close: () => Promise<void>
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function projectWithModule(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-tools-run-'))
  await writeFile(
    join(root, 'mt.json'),
    JSON.stringify({ project: { name: 'tools-fixture' }, pipelines: ['pipeline.mjs'] }),
  )
  await writeFile(join(root, 'pipeline.mjs'), MODULE)
  for (const [path, contents] of Object.entries(files)) {
    await writeFile(join(root, path), contents)
  }
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  return root
}

async function startRoute(root: string): Promise<RouteServer> {
  const app = createApp()
  app.use(
    defineEventHandler((event) => {
      ;(event.context as { mtProjectRoot?: string }).mtProjectRoot = root
    }),
  )
  const router = createRouter()
  router.use('/api/tools/run', runToolRoute)
  app.use(router)
  const server = createServer(toNodeListener(app))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const close = (): Promise<void> =>
    new Promise((done) => {
      server.close(() => done())
    })
  cleanups.push(close)
  return { url: `http://127.0.0.1:${port}`, close }
}

/** h3 renders `createError({ statusMessage })` as `statusMessage`; accept either field. */
async function errorText(response: Response): Promise<string> {
  const body = (await response.json()) as { message?: string; statusMessage?: string }
  return body.statusMessage ?? body.message ?? ''
}

async function post(url: string, body: unknown): Promise<Response> {
  return fetch(`${url}/api/tools/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

interface ToolRunBody {
  id: string
  toolName: string
  pipelineId: string
  toolVersion: string
  output: {
    id: string
    items?: unknown
    variables: Array<{ name: string; value: unknown }>
    meta?: unknown
  }
  durationMs: number
  inputBytes: number
  outputBytes: number
  logCount: number
  logs: string[]
}

describe('POST /api/tools/run', () => {
  it('invokes the tool standalone and returns the persisted output plus captured logs', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    const response = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'upper',
      input: { item: 'hello', meta: { chapterId: 'c1' } },
    })
    expect(response.status).toBe(200)

    const body = (await response.json()) as ToolRunBody
    expect(body.id).toMatch(/^tool-[0-9a-f-]{36}$/)
    expect(body.toolName).toBe('upper')
    expect(body.pipelineId).toBe('tools-pipeline')
    expect(typeof body.durationMs).toBe('number')
    expect(body.durationMs).toBeGreaterThanOrEqual(0)

    // `toPersisted` drops `meta` and keeps the non-ephemeral `item` variable.
    expect(body.output).not.toHaveProperty('meta')
    const item = body.output.variables.find((variable) => variable.name === 'item')
    expect(item?.value).toBe('HELLO')

    expect(body.logs).toHaveLength(1)
    expect(body.logs[0]).toContain('[INFO] upper invoked')

    // Metrics: the tool version, the byte length of the JSON exchange in and the persisted
    // projection out, plus the number of captured log lines.
    expect(body.toolVersion).toBe('1.0.0')
    expect(body.logCount).toBe(1)
    expect(body.inputBytes).toBe(
      Buffer.byteLength(
        JSON.stringify({ item: 'hello', meta: { chapterId: 'c1' }, variables: [] }),
        'utf8',
      ),
    )
    expect(body.outputBytes).toBe(Buffer.byteLength(JSON.stringify(body.output), 'utf8'))
    expect(body.outputBytes).toBeGreaterThan(0)
  })

  it('accepts the drawer default template and loose variables shapes', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    // The graph JSON editor starts from `{ item: null, meta: {}, variables: {} }`.
    const template = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'upper',
      input: { item: null, meta: {}, variables: {} },
    })
    expect(template.status).toBe(200)

    const map = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'upper',
      input: { item: 'go', meta: {}, variables: { tone: 'formal' } },
    })
    expect(map.status).toBe(200)
    const mapBody = (await map.json()) as ToolRunBody
    const tone = mapBody.output.variables.find((entry) => entry.name === 'tone')
    expect(tone?.value).toBe('formal')

    const list = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'upper',
      input: { item: 'go', meta: {}, variables: [{ name: 'lang', value: 'en' }] },
    })
    expect(list.status).toBe(200)
    const listBody = (await list.json()) as ToolRunBody
    expect(listBody.output.variables.find((entry) => entry.name === 'lang')?.value).toBe('en')
  })

  it('narrows the lookup to one exported pipeline through pipelineName', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    const named = await post(url, {
      declared: 'pipeline.mjs',
      pipelineName: 'toolsPipeline',
      toolName: 'upper',
      input: { item: 'hi' },
    })
    expect(named.status).toBe(200)

    // `upper` lives only in toolsPipeline, so naming the other export cannot find it.
    const wrong = await post(url, {
      declared: 'pipeline.mjs',
      pipelineName: 'failingPipeline',
      toolName: 'upper',
      input: { item: 'hi' },
    })
    expect(wrong.status).toBe(404)
  })

  it('rejects a missing declared/toolName and a non-object input with 400', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    const noDeclared = await post(url, { toolName: 'upper', input: { item: 'x' } })
    expect(noDeclared.status).toBe(400)
    expect(await errorText(noDeclared)).toContain('declared')

    const noTool = await post(url, { declared: 'pipeline.mjs', input: { item: 'x' } })
    expect(noTool.status).toBe(400)

    const badInput = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'upper',
      input: 'just a string',
    })
    expect(badInput.status).toBe(400)
    expect(await errorText(badInput)).toContain('JSON object')

    const noInput = await post(url, { declared: 'pipeline.mjs', toolName: 'upper' })
    expect(noInput.status).toBe(400)
  })

  it('returns 404 for an unknown tool and for an undeclared pipeline file', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    const unknownTool = await post(url, {
      declared: 'pipeline.mjs',
      toolName: 'missing',
      input: { item: 'x' },
    })
    expect(unknownTool.status).toBe(404)
    expect(await errorText(unknownTool)).toContain('missing')

    const undeclared = await post(url, {
      declared: 'other.mjs',
      toolName: 'upper',
      input: { item: 'x' },
    })
    expect(undeclared.status).toBe(404)
  })

  it('reports an invoke failure as 500 with the precise tool error', async () => {
    const root = await projectWithModule()
    const { url } = await startRoute(root)

    const response = await post(url, {
      declared: 'pipeline.mjs',
      pipelineName: 'failingPipeline',
      toolName: 'boom',
      input: { item: 'x' },
    })
    expect(response.status).toBe(500)
    expect(await errorText(response)).toContain("Tool 'boom' failed: kaboom")
  })
})
