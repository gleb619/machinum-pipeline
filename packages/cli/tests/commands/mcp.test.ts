import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mcpCommand } from '../../src/commands/mcp.js'

describe('mt mcp', () => {
  let projectRoot: string
  let output: string

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'mt-cli-mcp-'))
    vi.stubEnv('MT_PROJECT_ROOT', projectRoot)
    output = ''
    const writeStdout = ((
      chunk: string | Uint8Array,
      callback?: (error?: Error | null) => void,
    ) => {
      output += String(chunk)
      callback?.()
      return true
    }) as unknown as typeof process.stdout.write
    vi.spyOn(process.stdout, 'write').mockImplementation(writeStdout)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(projectRoot, { recursive: true, force: true })
  })

  it('answers JSON-RPC requests on stdout', async () => {
    const input = new PassThrough()
    const server = mcpCommand(input)
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`)
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
    input.end()
    await server

    const lines = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(lines[0]).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { serverInfo: { name: 'mt-mcp' } },
    })
    const tools = (lines[1] as { result: { tools: { name: string }[] } }).result.tools
    expect(tools.map((tool) => tool.name)).toContain('agent_prompt')
  })
})
