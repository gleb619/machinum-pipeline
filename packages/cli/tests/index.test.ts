import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCommand } from '../src/commands/agent.js'
import { explainCommand } from '../src/commands/explain.js'
import { infoCommand } from '../src/commands/info.js'
import { initCommand } from '../src/commands/init.js'
import { inspectCommand } from '../src/commands/inspect.js'
import { installCommand } from '../src/commands/install.js'
import { listRunsCommand } from '../src/commands/list.js'
import { runCommand } from '../src/commands/run.js'
import { skillCommand } from '../src/commands/skill.js'
import { vaultCommand } from '../src/commands/vault.js'
import { main } from '../src/index.js'

vi.mock('../src/commands/info.js', () => ({
  infoCommand: vi.fn(),
}))

vi.mock('../src/commands/init.js', () => ({
  initCommand: vi.fn(),
}))

vi.mock('../src/commands/explain.js', () => ({
  explainCommand: vi.fn(),
}))

vi.mock('../src/commands/install.js', () => ({
  installCommand: vi.fn(),
}))

vi.mock('../src/commands/run.js', () => ({
  runCommand: vi.fn(),
}))

vi.mock('../src/commands/list.js', () => ({
  listRunsCommand: vi.fn(),
}))

vi.mock('../src/commands/inspect.js', () => ({
  inspectCommand: vi.fn(),
}))

vi.mock('../src/commands/vault.js', () => ({
  vaultCommand: vi.fn(),
}))

vi.mock('../src/commands/skill.js', () => ({
  skillCommand: vi.fn(),
}))

vi.mock('../src/commands/agent.js', () => ({
  agentCommand: vi.fn(),
}))

describe('CLI entry point', () => {
  let originalArgv: string[]

  beforeEach(() => {
    originalArgv = process.argv
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null | undefined) => {
      throw new Error(`process.exit called with ${code}`)
    })
  })

  afterEach(() => {
    process.argv = originalArgv
    vi.restoreAllMocks()
  })

  it('calls init command', async () => {
    process.argv = ['node', 'mt', 'init', 'my-project']
    await main()
    expect(initCommand).toHaveBeenCalledWith({ projectName: 'my-project' })
  })

  it('calls init command with settings', async () => {
    process.argv = ['node', 'mt', 'init', '--settings', '{"model":"gpt-4"}']
    await main()
    expect(initCommand).toHaveBeenCalledWith({
      projectName: undefined,
      settings: { model: 'gpt-4' },
    })
  })

  it('calls run command', async () => {
    process.argv = ['node', 'mt', 'run', 'pipeline.ts']
    await main()
    expect(runCommand).toHaveBeenCalledWith(['pipeline.ts'])
  })

  it('calls explain command', async () => {
    process.argv = ['node', 'mt', 'explain', 'pipeline.ts', '--json']
    await main()
    expect(explainCommand).toHaveBeenCalledWith(['pipeline.ts', '--json'])
  })

  it('calls install command', async () => {
    process.argv = ['node', 'mt', 'install']
    await main()
    expect(installCommand).toHaveBeenCalledWith([])
  })

  it('calls ls runs command', async () => {
    process.argv = ['node', 'mt', 'ls', 'runs']
    await main()
    expect(listRunsCommand).toHaveBeenCalledWith([])
  })

  it('calls inspect command', async () => {
    process.argv = ['node', 'mt', 'inspect', 'run-123']
    await main()
    expect(inspectCommand).toHaveBeenCalledWith(['run-123'])
  })

  it('calls info command', async () => {
    process.argv = ['node', 'mt', 'info', '--json']
    await main()
    expect(infoCommand).toHaveBeenCalledWith(['--json'])
  })

  it('calls vault command', async () => {
    process.argv = ['node', 'mt', 'vault', 'list']
    await main()
    expect(vaultCommand).toHaveBeenCalledWith(['list'])
  })

  it('calls skill command', async () => {
    process.argv = ['node', 'mt', 'skill', '--path']
    await main()
    expect(skillCommand).toHaveBeenCalledWith(['--path'])
  })

  it('calls agent command', async () => {
    process.argv = ['node', 'mt', 'agent', '-p', 'hi', '--mode', 'book']
    await main()
    expect(agentCommand).toHaveBeenCalledWith(['-p', 'hi', '--mode', 'book'])
  })

  it('shows help for --help', async () => {
    process.argv = ['node', 'mt', '--help']
    await main()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Usage: mt <command>'))
  })

  it('shows version for --version', async () => {
    process.argv = ['node', 'mt', '--version']
    await main()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('mt 0.1.0'))
  })

  it('fails for unknown command', async () => {
    process.argv = ['node', 'mt', 'unknown']
    await expect(main()).rejects.toThrow('process.exit called with 1')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Unknown command: unknown'))
  })
})
