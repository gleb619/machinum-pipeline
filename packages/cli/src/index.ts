#!/usr/bin/env node
// Side-effect import: registers the optional metrics sink factories (Prometheus/OTel/Sentry/Langfuse).
import '@mt/integrations'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Vault refs `vlt:` / `keepass:` resolve through the core registry only once @mt/plugins has
// registered its backends; every command in this process loads the vault, so register here.
import '@mt/plugins'
// Builtin filters for `mt.json -> filters` builtin bindings. `mt run`/`resume`/`explain`
// also import the CLI filters shim, but `mt serve` and `mt mcp` load project pipelines in
// lazily imported server modules, so the entry point wires the builtin set for them.
import '@mt/filters'

import { doctorCommand } from './commands/doctor.js'
import { explainCommand } from './commands/explain.js'
import { infoCommand } from './commands/info.js'
import { initCommand } from './commands/init.js'
import { inspectCommand } from './commands/inspect.js'
import { listRunsCommand } from './commands/list.js'
import { remoteCommand } from './commands/remote.js'
import { resumeCommand } from './commands/resume.js'
import { runCommand } from './commands/run.js'
import { toolCommand } from './commands/tool.js'
import { toolsCommand } from './commands/tools.js'
import { workerCommand } from './commands/worker.js'

export async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const command = args[0] ?? ''

  switch (command) {
    case 'init': {
      const { parseInitArgs } = await import('./utils/args.js')
      const initOptions = parseInitArgs(args.slice(1))
      await initCommand(initOptions)
      break
    }
    case 'run':
      await runCommand(args.slice(1))
      break
    case 'explain':
      await explainCommand(args.slice(1))
      break
    case 'resume':
      await resumeCommand(args.slice(1))
      break
    case 'remote':
      await remoteCommand(args.slice(1))
      break
    case 'ls':
      if (args[1] === 'runs') {
        await listRunsCommand(args.slice(2))
      } else {
        console.error('Usage: mt ls runs')
        process.exit(1)
      }
      break
    case 'inspect':
      await inspectCommand(args.slice(1))
      break
    case 'info':
      await infoCommand(args.slice(1))
      break
    case 'doctor':
      await doctorCommand(args.slice(1))
      break
    case 'tool':
      await toolCommand(args.slice(1))
      break
    case 'tools':
      await toolsCommand(args.slice(1))
      break
    case 'worker':
      await workerCommand(args.slice(1))
      break
    case 'serve': {
      // Lazy-load: h3 + SQLite driver are only needed for serving
      const { serveCommand } = await import('./commands/serve.js')
      await serveCommand(args.slice(1))
      break
    }
    case 'router': {
      // Lazy-load: h3 + the OpenRouter key pool are only needed for serving
      const { routerCommand } = await import('./commands/router.js')
      await routerCommand(args.slice(1))
      break
    }
    case 'install': {
      const { installCommand } = await import('./commands/install.js')
      await installCommand(args.slice(1))
      break
    }
    case 'vault': {
      const { vaultCommand } = await import('./commands/vault.js')
      await vaultCommand(args.slice(1))
      break
    }
    case 'skill': {
      const { skillCommand } = await import('./commands/skill.js')
      await skillCommand(args.slice(1))
      break
    }
    case 'agent': {
      // Lazy-load: the agent runtime pulls Pi (optional dependency) only when used
      const { agentCommand } = await import('./commands/agent.js')
      await agentCommand(args.slice(1))
      break
    }
    case 'mcp': {
      // Lazy-load: the MCP server package is only needed for `mt mcp`
      const { mcpCommand } = await import('./commands/mcp.js')
      await mcpCommand()
      break
    }
    case '--help':
    case '-h':
    case '':
      console.log(`Mt — Pluggable document processing orchestration engine

Usage: mt <command> [options]

Commands:
  init                    Scaffold a new Mt project
  run <pipeline.ts>      Execute a pipeline (foreground; --only <1-3,5> selects chapters, --remote [url] runs it on a remote mt serve) [--json|--jsonl]
  explain <pipeline.ts>  Describe the declared dataflow without executing it [--pipeline <name>] [--json]
  install                Run the scripts.install lifecycle hook from mt.json
  resume <runId>         Resume a paused/failed run (--remote [url] re-attaches to a remote run) [--json|--jsonl]
  remote sync [opts]      Push/pull project files with a remote mt serve (--push|--pull, --dry-run, --prune, --watch)
  ls runs                List all runs
  inspect <runId>        Show run details (events, step logs, failures) [--events <n>] [--steps <n>]
  info                   Show effective mt.json (secrets masked) and .mt state/runs [--json] [--runs <n>]
  doctor                 Preflight config, backend, vault refs and stages [--json] [--probe]
  tool <name>            Invoke a tool standalone [--pipeline <file>] (JSON envelope on stdin/stdout)
  tools <list|call>      Tool catalogue (list) or single-tool invocation (call) [--json]
  worker [opts]           Run a pull worker for a main mt serve (--main <url> [--token-ref] [--tag])
  serve [opts]            Start admin backend + built-in router (--no-router, --token-ref, -d|--detach)
  router [opts]          Start LLM router proxy (--help)
  vault <sub>            Manage the vault: list|show|add|rm|path|init|vlt-install|vlt-status (--help)
  skill [opts]           Print/install the agent skill (SKILL.md): --out|--install|--target|--path (--help)
  agent [opts]           Run the mt agent (one-shot -p or REPL): --mode|--model|--cwd|--json (--help)
  mcp                    Start MCP server over stdio

Options:
  --help, -h             Show this help message
  --version, -v          Show version
`)
      break
    case '--version':
    case '-v':
      console.log('mt 0.1.0')
      break
    default:
      console.error(`Unknown command: ${command}`)
      console.error('Run mt --help for usage information')
      process.exit(1)
  }
}

function isEntrypoint(): boolean {
  try {
    return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    // e.g. bundled single-file binary: argv[1] is a virtual path
    return false
  }
}

const isMain = isEntrypoint()
if (isMain) {
  main().catch((err: unknown) => {
    console.error('Fatal error:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
