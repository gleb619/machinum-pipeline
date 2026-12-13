import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import {
  MCP_CONFIG_FILES,
  MCP_METHODS,
  MCP_PROMPTS,
  MCP_RESOURCES,
  MCP_TOOLS,
} from '../../server/utils/mcp-catalogue.js'

interface ToolRow {
  name: string
  description: string
  args: Array<{ name: string; type: string; required: boolean; description: string }>
}

interface SurfaceBody {
  schemaVersion: number
  server: { name: string; version: string; protocolVersion: string }
  transports: Array<{ kind: string; command: string; default: boolean }>
  capabilities: { tools: boolean; resources: boolean; prompts: boolean }
  methods: Array<{ method: string; description: string }>
  tools: ToolRow[]
  resources: Array<{ uri: string; name: string; mimeType: string }>
  prompts: Array<{ name: string; description: string }>
  client: { path: string; config: string }
  configured: boolean
  configFiles: string[]
  configWarnings: string[]
}

const cleanups: Array<() => Promise<void>> = []
const repoPackages = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const mcpHandlers = join(repoPackages, 'mcp', 'dist', 'handlers.js')
const hasMcpBuild = existsSync(mcpHandlers)

interface McpHandlers {
  handleInitialize(): { capabilities: Record<string, unknown> }
  handleToolsList(): {
    tools: Array<{
      name: string
      description: string
      inputSchema: { properties: Record<string, { type: string }>; required?: string[] }
    }>
  }
}

async function importMcpHandlers(): Promise<McpHandlers> {
  return (await import(pathToFileURL(mcpHandlers).href)) as McpHandlers
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function project(files: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-mcp-'))
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
  }
  cleanups.push(async () => rm(root, { recursive: true, force: true }))
  return root
}

async function serve(projectRoot: string): Promise<BackendHandle> {
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot,
  })
  cleanups.push(async () => handle.close())
  return handle
}

async function surface(projectRoot: string): Promise<SurfaceBody> {
  const handle = await serve(projectRoot)
  const response = await fetch(`${handle.url}/api/mcp`)
  expect(response.status).toBe(200)
  return (await response.json()) as SurfaceBody
}

describe('GET /api/mcp', () => {
  it('lists the transport, methods, tools, resources and prompts without a project', async () => {
    const body = await surface(await project())

    expect(body.schemaVersion).toBe(1)
    expect(body.server).toEqual({
      name: 'mt-mcp',
      version: '0.1.0',
      protocolVersion: '2024-11-05',
    })
    expect(body.transports).toEqual([
      expect.objectContaining({ kind: 'stdio', command: 'mt mcp', default: true }),
    ])
    expect(body.methods).toEqual(MCP_METHODS)
    expect(body.capabilities).toEqual({ tools: true, resources: true, prompts: false })

    expect(body.tools.map((tool) => tool.name)).toEqual(MCP_TOOLS.map((tool) => tool.name))
    expect(body.resources).toEqual(MCP_RESOURCES)
    expect(body.prompts).toEqual(MCP_PROMPTS)
  })

  it('serves a copyable client snippet rooted at the served project', async () => {
    const root = await project()
    const body = await surface(root)

    expect(body.client.path).toBe('claude_desktop_config.json')
    const config = JSON.parse(body.client.config) as {
      mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>
    }
    expect(config.mcpServers['machinum-pipeline']).toEqual({
      command: 'mt',
      args: ['mcp'],
      env: { MT_PROJECT_ROOT: root },
    })
  })

  it('is disabled without an MCP client config file', async () => {
    const bare = await surface(await project())
    expect(bare.configured).toBe(false)
    expect(bare.configFiles).toEqual([])
    expect(bare.configWarnings).toEqual([])
  })

  it('is disabled when the config file registers no server', async () => {
    const body = await surface(await project({ [MCP_CONFIG_FILES[0]]: '{}' }))
    expect(body.configured).toBe(false)
    expect(body.configFiles).toEqual([])
    expect(body.configWarnings).toEqual([])
  })

  it('is disabled when the config file registers another server', async () => {
    const config = JSON.stringify({
      mcpServers: { other: { command: 'node', args: ['server.js'] } },
    })
    const body = await surface(await project({ [MCP_CONFIG_FILES[0]]: config }))
    expect(body.configured).toBe(false)
    expect(body.configFiles).toEqual([])
  })

  it('is configured when a server entry launches mt mcp', async () => {
    const config = JSON.stringify({
      mcpServers: {
        other: { command: 'node', args: ['server.js'] },
        'machinum-pipeline': { command: 'mt', args: ['mcp'] },
      },
    })
    const body = await surface(await project({ [MCP_CONFIG_FILES[0]]: config }))
    expect(body.configured).toBe(true)
    expect(body.configFiles).toEqual([MCP_CONFIG_FILES[0]])
    expect(body.configWarnings).toEqual([])
  })

  it('accepts an absolute mt-cli path and a nested args list', async () => {
    const config = JSON.stringify({
      mcpServers: { mt: { command: '/usr/local/bin/mt-cli', args: ['--verbose', 'mcp'] } },
    })
    const body = await surface(await project({ [MCP_CONFIG_FILES[1]]: config }))
    expect(body.configured).toBe(true)
    expect(body.configFiles).toEqual([MCP_CONFIG_FILES[1]])
  })

  it('reports broken JSON as a warning, never as configured', async () => {
    const body = await surface(await project({ [MCP_CONFIG_FILES[0]]: '{ "mcpServers": ' }))
    expect(body.configured).toBe(false)
    expect(body.configFiles).toEqual([])
    expect(body.configWarnings).toEqual([`${MCP_CONFIG_FILES[0]}: invalid JSON`])
  })

  it('reads only the config files: a project with no mt.json still answers', async () => {
    const root = await project({ 'pipelines/broken.ts': 'throw new Error("must not load")' })
    const body = await surface(root)
    expect(body.tools.length).toBeGreaterThan(0)
  })
})

describe('MCP catalogue drift', () => {
  it.skipIf(!hasMcpBuild)('mirrors the descriptors of the MCP tool registry', async () => {
    const handlers = await importMcpHandlers()
    const declared = handlers.handleToolsList().tools

    expect(MCP_TOOLS.map((tool) => tool.name)).toEqual(declared.map((tool) => tool.name))
    for (const tool of declared) {
      const row = MCP_TOOLS.find((entry) => entry.name === tool.name)
      expect(row, tool.name).toBeDefined()
      expect(row?.description).toBe(tool.description)
      const required = new Set(tool.inputSchema.required ?? [])
      expect(row?.args.map((arg) => arg.name)).toEqual(Object.keys(tool.inputSchema.properties))
      for (const arg of row?.args ?? []) {
        expect(arg.type, `${tool.name}.${arg.name}`).toBe(
          tool.inputSchema.properties[arg.name]?.type,
        )
        expect(arg.required, `${tool.name}.${arg.name}`).toBe(required.has(arg.name))
      }
    }
  })

  it('mirrors every method the JSON-RPC dispatcher answers', async () => {
    const source = await readFile(join(repoPackages, 'mcp', 'src', 'server.ts'), 'utf8')
    const header = source.indexOf('switch (method) {')
    expect(header, 'handleRequest must dispatch on the method').toBeGreaterThan(-1)

    const open = source.indexOf('{', header)
    let depth = 0
    let close = -1
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth += 1
      else if (source[i] === '}') {
        depth -= 1
        if (depth === 0) {
          close = i
          break
        }
      }
    }
    expect(close, 'the method switch must close').toBeGreaterThan(-1)

    const dispatched = [...source.slice(open + 1, close).matchAll(/case\s+'([^']+)'\s*:/g)].flatMap(
      (match) => (match[1] === undefined ? [] : [match[1]]),
    )

    expect(dispatched).not.toHaveLength(0)
    expect(dispatched.sort()).toEqual(MCP_METHODS.map((method) => method.method).sort())
  })

  it('mirrors every resource URI prefix the handler reads', async () => {
    const source = await readFile(
      join(repoPackages, 'mcp', 'src', 'handlers', 'resources.ts'),
      'utf8',
    )
    for (const resource of MCP_RESOURCES) {
      const prefix = resource.uri.slice(0, resource.uri.indexOf('<'))
      expect(source, resource.uri).toContain(prefix)
    }
  })

  it.skipIf(!hasMcpBuild)(
    'advertises no prompts capability, matching the empty prompt table',
    async () => {
      const handlers = await importMcpHandlers()
      const capabilities = handlers.handleInitialize().capabilities
      expect('prompts' in capabilities).toBe(false)
      expect(MCP_PROMPTS).toEqual([])
    },
  )
})
