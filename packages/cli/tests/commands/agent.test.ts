import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AgentEvent, AgentRuntime, AgentRuntimeOptions } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentCommand } from '../../src/commands/agent.js'

type Emit = (event: AgentEvent) => void

/** Turn script of the fake runtime; decides which events one prompt emits. */
type Script = (text: string, emit: Emit) => void | Promise<void>

/** Multi-line tool output: proves every log line stays one physical line. */
const TOOL_OUTPUT = 'Pipelines:\n(none)'

const ANSWER: Script = (text, emit) => {
  emit({ type: 'agent_start' })
  emit({ type: 'tool_start', id: 'call-1', name: 'mt_list', args: { runs: false } })
  emit({ type: 'tool_end', id: 'call-1', name: 'mt_list', ok: true, output: TOOL_OUTPUT })
  emit({ type: 'text_delta', text: `answer: ${text}` })
  emit({ type: 'agent_end' })
}

class FakeRuntime implements AgentRuntime {
  prompts: string[] = []
  aborts = 0
  disposes = 0
  /** Resolves when a turn starts, so the SIGINT test never races the listener. */
  readonly started: Promise<void>
  private markStarted: (() => void) | undefined
  private release: (() => void) | undefined

  constructor(
    private readonly script: Script = ANSWER,
    private readonly hang = false,
  ) {
    this.started = new Promise<void>((start) => {
      this.markStarted = start
    })
  }

  async prompt(text: string, onEvent: Emit): Promise<void> {
    this.prompts.push(text)
    this.markStarted?.()
    if (this.hang) {
      await new Promise<void>((done) => {
        this.release = done
      })
      onEvent({ type: 'agent_end', error: 'aborted' })
      return
    }
    await this.script(text, onEvent)
  }

  abort(): void {
    this.aborts += 1
    this.release?.()
  }

  dispose(): void {
    this.disposes += 1
  }
}

async function* linesOf(items: string[]): AsyncGenerator<string> {
  for (const line of items) yield line
}

const USAGE_ERRORS: [string[], string][] = [
  [['--bogus'], 'Unknown option: --bogus'],
  [['extra'], 'Unexpected argument: extra'],
  [['-p'], 'Option -p requires a prompt'],
  [['--mode'], 'Option --mode requires a value'],
  [['--mode', 'deepseek'], 'Unknown mode: deepseek (expected assist|book)'],
  [['--model'], 'Option --model requires a value'],
  [['--cwd'], 'Option --cwd requires a value'],
]

describe('agent command', () => {
  let testDir: string
  let originalCwd: string
  let stdout: string
  let stderr: string
  let runtime: FakeRuntime | undefined
  let calls: AgentRuntimeOptions[] = []

  /** Fake runtime factory (no network, no Pi); `runtime`/`calls` record its use. */
  function fake(
    script: Script = ANSWER,
    hang = false,
  ): {
    createRuntime: (options: AgentRuntimeOptions) => Promise<AgentRuntime>
  } {
    return {
      createRuntime: async (options: AgentRuntimeOptions) => {
        calls.push(options)
        runtime = new FakeRuntime(script, hang)
        return runtime
      },
    }
  }

  /** The runtime the command actually got; throws when it was never created. */
  function built(): FakeRuntime {
    if (!runtime) throw new Error('agent command created no runtime')
    return runtime
  }

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-agent-test-'))
    originalCwd = process.cwd()
    process.chdir(testDir)
    stdout = ''
    stderr = ''
    calls = []
    runtime = undefined
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stdout += String(chunk)
      return true
    })
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      stdout += `${a.join(' ')}\n`
    })
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      stderr += `${a.join(' ')}\n`
    })
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${code}`)
    })
  })

  afterEach(async () => {
    process.chdir(originalCwd)
    vi.restoreAllMocks()
    process.removeAllListeners('SIGINT')
    await rm(testDir, { recursive: true, force: true })
  })

  describe('one-shot (-p)', () => {
    it('runs one turn and prints the answer on stdout', async () => {
      await agentCommand(['-p', 'hi', '--mode', 'book'], fake())
      expect(built().prompts).toEqual(['hi'])
      expect(stdout).toBe('answer: hi\n')
      expect(built().disposes).toBe(1)
    })

    it('maps --mode/--model/--cwd to the runtime options', async () => {
      await agentCommand(
        ['-p', 'hi', '--mode', 'book', '--model', 'llama3', '--cwd', 'sub/project'],
        fake(),
      )
      expect(calls).toEqual([
        { cwd: resolve(testDir, 'sub/project'), mode: 'book', model: 'llama3' },
      ])
    })

    it('defaults to assist mode with no model override', async () => {
      await agentCommand(['-p', 'hi'], fake())
      expect(calls).toEqual([{ cwd: resolve(testDir), mode: 'assist' }])
    })

    it('logs tool events on stderr as single formatLogLine lines', async () => {
      await agentCommand(['-p', 'hi'], fake())
      expect(stderr).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[INFO\] tool mt_list \{/)
      expect(stderr).toMatch(/\[INFO\] tool mt_list done \{"output":"Pipelines:\\n\(none\)"\}/)
      expect(stderr.split('\n').filter((line) => line.startsWith('Pipelines:'))).toEqual([])
    })

    it('--json prints every event as one JSON line on stdout', async () => {
      await agentCommand(['-p', 'hi', '--json'], fake())
      const events = stdout
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as AgentEvent)
      expect(events.map((event) => event.type)).toEqual([
        'agent_start',
        'tool_start',
        'tool_end',
        'text_delta',
        'agent_end',
      ])
      expect(stderr).toBe('')
    })

    it('exits 1 when the turn ends with an error', async () => {
      await expect(
        agentCommand(
          ['-p', 'hi'],
          fake((_text, emit) => {
            emit({ type: 'agent_end', error: 'no API key' })
          }),
        ),
      ).rejects.toThrow('EXIT 1')
      expect(stderr).toContain('[ERROR] agent ended with an error: no API key')
      expect(built().disposes).toBe(1)
    })

    it('exits 1 when the runtime throws', async () => {
      await expect(
        agentCommand(
          ['-p', 'hi'],
          fake(() => {
            throw new Error('boom')
          }),
        ),
      ).rejects.toThrow('EXIT 1')
      expect(stderr).toContain('[ERROR] agent turn failed: boom')
      expect(built().disposes).toBe(1)
    })

    it('reports a runtime creation failure and exits 1', async () => {
      await expect(
        agentCommand(['-p', 'hi'], {
          createRuntime: async () => {
            throw new Error('No vault entry "agent"')
          },
        }),
      ).rejects.toThrow('EXIT 1')
      expect(stderr).toContain('Error: No vault entry "agent"')
      expect(stdout).toBe('')
      expect(runtime).toBeUndefined()
    })

    it('aborts a running turn on SIGINT and exits 1', async () => {
      const hanging = new FakeRuntime(ANSWER, true)
      runtime = hanging
      const running = agentCommand(['-p', 'hi'], {
        createRuntime: async () => hanging,
      })
      await hanging.started
      const listener = process.listeners('SIGINT').at(-1)
      if (!listener) throw new Error('SIGINT listener missing')
      listener('SIGINT')
      await expect(running).rejects.toThrow('EXIT 1')
      expect(hanging.aborts).toBe(1)
      expect(hanging.disposes).toBe(1)
      expect(stdout).toBe('')
      expect(stderr).toContain('[WARN] SIGINT received: aborting the agent turn...')
      expect(stderr).toContain('[WARN] agent turn aborted')
      expect(process.listeners('SIGINT')).toEqual([])
    })
  })

  describe('REPL', () => {
    it('runs one turn per input line and stops on .exit', async () => {
      await agentCommand([], {
        ...fake(),
        lines: linesOf(['first', '', 'second', '.exit', 'third']),
      })
      expect(built().prompts).toEqual(['first', 'second'])
      expect(stdout).toContain('answer: first')
      expect(stdout).toContain('answer: second')
      expect(built().disposes).toBe(1)
    })

    it('prints the banner and ends on stdin EOF', async () => {
      await agentCommand(['--mode', 'book', '--model', 'llama3'], {
        ...fake(),
        lines: linesOf(['go']),
      })
      expect(stderr).toContain(`mt agent (book) on ${resolve(testDir)} · llama3`)
      expect(stderr).toContain('Ctrl-C to abort a turn')
      expect(built().prompts).toEqual(['go'])
      expect(built().disposes).toBe(1)
    })

    it('keeps the REPL alive after a failed turn', async () => {
      let turns = 0
      await agentCommand([], {
        ...fake((_text, emit) => {
          turns += 1
          if (turns === 1) emit({ type: 'agent_end', error: 'nope' })
          else emit({ type: 'text_delta', text: 'answer: good' })
        }),
        lines: linesOf(['bad', 'good']),
      })
      expect(stderr).toContain('[ERROR] agent ended with an error: nope')
      expect(stdout).toContain('answer: good')
      expect(built().disposes).toBe(1)
    })
  })

  describe('usage', () => {
    it('--help lists the flags and never builds a runtime', async () => {
      await agentCommand(['--help'], fake())
      const flags = ['-p', '--prompt', '--mode', '--model', '--cwd', '--json', '--help']
      for (const flag of flags) expect(stdout).toContain(flag)
      expect(runtime).toBeUndefined()
      expect(calls).toEqual([])
    })

    it.each(USAGE_ERRORS)('rejects %j with exit 1', async (args, message) => {
      await expect(agentCommand(args, fake())).rejects.toThrow('EXIT 1')
      expect(stderr).toContain(`Error: ${message}`)
      expect(stderr).toContain('Usage: mt agent')
      expect(stdout).toBe('')
      expect(runtime).toBeUndefined()
    })
  })
})
