#!/usr/bin/env node
// Builtin filters are wired here on purpose: `mt serve` / `mt mcp` load project
// pipelines inside lazily imported modules and rely on the entry point having
// registered them before dispatch.
import '@mt/filters'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const command = args[0] ?? ''
  if (command !== '--version' && command !== '-v' && command !== '--help' && command !== '-h' && command !== '') {
    await import('@mt/integrations')
    await import('@mt/plugins')
  }
  switch (command) {
    case 'init': {
      const { parseInitArgs } = await import('./utils/args.js')
      const initOptions = parseInitArgs(args.slice(1))
      const { initCommand } = await import('./commands/init.js')
      await initCommand(initOptions)
      break
    }
    case 'run': {
      const { runCommand } = await import('./commands/run.js')
      await runCommand(args.slice(1))
      break
    }
    case 'explain': {
      const { explainCommand } = await import('./commands/explain.js')
      await explainCommand(args.slice(1))
      break
    }
    case 'resume': {
      const { resumeCommand } = await import('./commands/resume.js')
      await resumeCommand(args.slice(1))
      break
    }
    case 'remote': {
      const { remoteCommand } = await import('./commands/remote.js')
      await remoteCommand(args.slice(1))
      break
    }
    case 'ls': {
      if (args[1] === 'runs') {
        const { listRunsCommand } = await import('./commands/list.js')
        await listRunsCommand(args.slice(2))
      } else {
        console.error('Usage: mt ls runs')
        process.exit(1)
      }
      break
    }
    case 'inspect': {
      const { inspectCommand } = await import('./commands/inspect.js')
      await inspectCommand(args.slice(1))
      break
    }
    case 'info': {
      const { infoCommand } = await import('./commands/info.js')
      await infoCommand(args.slice(1))
      break
    }
    case 'tool': {
      const { toolCommand } = await import('./commands/tool.js')
      await toolCommand(args.slice(1))
      break
    }
    case 'tools': {
      const { toolsCommand } = await import('./commands/tools.js')
      await toolsCommand(args.slice(1))
      break
    }
    case 'worker': {
      const { workerCommand } = await import('./commands/worker.js')
      await workerCommand(args.slice(1))
      break
    }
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
  run <pipeline.ts>      Execute a pipeline (foreground; --remote [url] runs it on a remote mt serve) [--json|--jsonl]
  explain <pipeline.ts>  Describe the declared dataflow without executing it [--pipeline <name>] [--json]
  install                Run the scripts.install lifecycle hook from mt.json
  resume <runId>         Resume a paused/failed run (--remote [url] re-attaches to a remote run) [--json|--jsonl]
  remote sync [opts]      Push/pull project files with a remote mt serve (--push|--pull, --dry-run, --prune, --watch)
  ls runs                List all runs
  inspect <runId>        Show run details
  info                   Show effective mt.json (secrets masked) and .mt state/runs [--json] [--runs <n>]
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
