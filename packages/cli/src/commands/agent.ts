import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { annotate, createAgentRuntime, useCase } from '@mt/core'
import type { AgentEvent, AgentMode, AgentRuntime, AgentRuntimeOptions } from '@mt/core'
import { OUTPUT_LIMIT, REPL_COMMANDS } from '../constants.js'
import { createStderrLogger } from './utils/standalone-tool-context.js'

// constants-allow: typed with a module-local type
const MODES: readonly AgentMode[] = ['assist', 'book']

// constants-allow: per-command help block stays in its command file
const USAGE = `Usage: mt agent [options]

Run the mt agent over this project (Pi session + mt tools).
Without -p it reads turns from stdin until EOF; Ctrl-C aborts the running turn.

Options:
  -p, --prompt <text>   Run one turn with <text>, print the answer and exit
  --mode <assist|book>  Agent mode (default: assist). book has no built-in file/shell tools
  --model <id>          Model override (default: MT_AGENT_MODEL / the vault entry model)
  --cwd <dir>           Project root (default: current directory)
  --json                Print every agent event as a JSON line on stdout
  -h, --help            Show this help

Examples:
  mt agent                                  # REPL on the current project
  mt agent --mode book                      # book pipeline operator only
  mt agent -p "which pipelines are declared?"
  mt agent -p "list runs" --json            # events as JSONL
`

interface AgentOptions {
  help: boolean
  json: boolean
  mode: AgentMode
  cwd: string
  prompt?: string
  model?: string
}

export interface AgentCommandDeps {
  /** Runtime factory; defaults to `@mt/core`'s `createAgentRuntime` (loads Pi lazily). */
  createRuntime?: (options: AgentRuntimeOptions) => Promise<AgentRuntime>
  /** REPL input lines; defaults to readline on stdin. */
  lines?: AsyncIterable<string>
}

const logger = createStderrLogger()

function fail(message: string): never {
  throw new Error(message)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isMode(value: string): value is AgentMode {
  return (MODES as readonly string[]).includes(value)
}

function valueFor(args: string[], index: number, flag: string, what = 'a value'): string {
  const value = args[index + 1]
  if (value === undefined || value === '' || value.startsWith('-')) {
    fail(`Option ${flag} requires ${what}`)
  }
  return value
}

function parseArgs(args: string[]): AgentOptions {
  const options: AgentOptions = { help: false, json: false, mode: 'assist', cwd: process.cwd() }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    switch (arg) {
      case '-h':
      case '--help':
        options.help = true
        break
      case '--json':
        options.json = true
        break
      case '-p':
      case '--prompt': {
        const value = valueFor(args, i, arg, 'a prompt')
        options.prompt = value
        i++
        break
      }
      case '--mode': {
        const value = valueFor(args, i, arg)
        if (!isMode(value)) fail(`Unknown mode: ${value} (expected ${MODES.join('|')})`)
        options.mode = value
        i++
        break
      }
      case '--model': {
        options.model = valueFor(args, i, arg)
        i++
        break
      }
      case '--cwd': {
        options.cwd = valueFor(args, i, arg)
        i++
        break
      }
      default:
        if (arg.startsWith('-')) fail(`Unknown option: ${arg}`)
        fail(`Unexpected argument: ${arg}`)
    }
  }
  return options
}

function clip(text: string): string {
  return text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}…` : text
}

/** Turn output state: `printedText` says whether stdout received text (plain mode). */
interface TurnState {
  printedText: boolean
}

function printEvent(event: AgentEvent, json: boolean, state: TurnState): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(event)}\n`)
    return
  }
  switch (event.type) {
    case 'text_delta':
      process.stdout.write(event.text)
      state.printedText = true
      break
    case 'tool_start':
      logger.info(`tool ${event.name}`, { id: event.id, args: event.args })
      break
    case 'tool_end':
      logger[event.ok ? 'info' : 'error'](`tool ${event.name} ${event.ok ? 'done' : 'failed'}`, {
        output: clip(event.output),
      })
      break
    case 'agent_end':
      if (event.error !== undefined) logger.error(`agent ended with an error: ${event.error}`)
      break
    case 'agent_start':
      break
  }
}

/**
 * Run one turn. Ctrl-C aborts it through `AgentRuntime.abort()` and the turn is reported
 * as failed; the caller decides whether the session continues (REPL) or exits (one-shot).
 */
async function runTurn(runtime: AgentRuntime, text: string, json: boolean): Promise<boolean> {
  const state: TurnState = { printedText: false }
  let aborted = false
  let failed = false
  const onSigint = (): void => {
    aborted = true
    logger.warn('SIGINT received: aborting the agent turn...')
    runtime.abort()
  }
  process.once('SIGINT', onSigint)
  try {
    await runtime.prompt(text, (event) => {
      if (event.type === 'agent_end' && event.error !== undefined) failed = true
      printEvent(event, json, state)
    })
  } catch (error) {
    failed = true
    logger.error(`agent turn failed: ${errorMessage(error)}`)
  } finally {
    process.removeListener('SIGINT', onSigint)
    if (!json && state.printedText) process.stdout.write('\n')
  }
  if (aborted) logger.warn('agent turn aborted')
  return !failed && !aborted
}

async function* stdinLines(): AsyncGenerator<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    for await (const line of rl) yield line
  } finally {
    rl.close()
  }
}

function writePrompt(): void {
  if (process.stdin.isTTY) process.stderr.write('> ')
}

async function repl(
  runtime: AgentRuntime,
  options: AgentOptions,
  deps: AgentCommandDeps,
): Promise<void> {
  const model = options.model === undefined ? '' : ` · ${options.model}`
  console.error(`mt agent (${options.mode}) on ${resolve(options.cwd)}${model}`)
  console.error(`Type a prompt, ${REPL_COMMANDS.join(' / ')} to quit, Ctrl-C to abort a turn.`)
  writePrompt()
  for await (const line of deps.lines ?? stdinLines()) {
    const text = line.trim()
    if (text === '') continue
    if (REPL_COMMANDS.includes(text)) return
    await runTurn(runtime, text, options.json)
    writePrompt()
  }
}

/**
 * `mt agent` — one-shot (`-p`) or interactive turns over an `AgentRuntime`.
 *
 * The assistant text is the document and goes to stdout (JSONL with `--json`); every
 * notice, tool trace and error is a single `formatLogLine` line on stderr. The endpoint
 * comes from the vault (`agent` entry by default); runtime failures exit 1 with the
 * resolver's message, which never carries a secret.
 */
export async function agentCommand(args: string[], deps: AgentCommandDeps = {}): Promise<void> {
  let options: AgentOptions
  try {
    options = parseArgs(args)
  } catch (error) {
    console.error(`Error: ${errorMessage(error)}`)
    console.error(USAGE)
    process.exit(1)
  }
  if (options.help) {
    console.log(USAGE)
    return
  }

  const runtimeOptions: AgentRuntimeOptions = {
    cwd: resolve(options.cwd),
    mode: options.mode,
    model: options.model,
  }

  let runtime: AgentRuntime
  try {
    runtime = await (deps.createRuntime ?? createAgentRuntime)(runtimeOptions)
  } catch (error) {
    console.error(`Error: ${errorMessage(error)}`)
    process.exit(1)
  }

  try {
    if (options.prompt !== undefined) {
      const ok = await runTurn(runtime, options.prompt, options.json)
      if (!ok) process.exit(1)
      return
    }
    await repl(runtime, options, deps)
  } finally {
    runtime.dispose()
  }
}

annotate(
  agentCommand,
  useCase('UC086', {
    name: 'Chat with the mt agent from the CLI',
    description: 'Run one-shot or interactive agent turns over a project.',
  }),
)
