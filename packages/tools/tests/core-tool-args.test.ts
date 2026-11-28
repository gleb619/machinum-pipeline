import type { Tool } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { dockerComposeEmitter } from '../src/core/docker-compose.js'
import { mdOutputEmitter } from '../src/core/md-outputs.js'
import * as tools from '../src/index.js'

/** Callable tools of `packages/tools/src/core` (exported instances plus the emitter factories). */
const CORE_TOOLS: Array<[string, Tool<unknown, unknown>]> = [
  ['llm-gate', tools.llmGate],
  ['chat-completion', tools.chatCompletion],
  ['run-prompt', tools.runPrompt],
  ['ollama', tools.ollamaTool],
  ['openrouter-free', tools.openrouterFree],
  ['openrouter-pool', tools.openrouterPool],
  ['translate-text', tools.translateText],
  ['llm-translate', tools.llmTranslate],
  ['context-window', tools.contextWindow],
  ['wait-for-file', tools.waitForFile],
  ['languagetool-install', tools.languagetoolInstall],
  ['docker-compose-emitter', dockerComposeEmitter({ services: ['ollama'] })],
  ['schema-sidecar-emit', mdOutputEmitter({ name: 'schema', filename: () => 'schema.json' })],
]

describe('core tool declared args', () => {
  it.each(CORE_TOOLS)('%s declares its exchange args', (_name, tool) => {
    const args = tool.args ?? []
    expect(args.length, `${tool.name}: no args declared`).toBeGreaterThan(0)
    expect(
      args.some((arg) => arg.target === 'item'),
      `${tool.name}: no item arg declared`,
    ).toBe(true)
    for (const arg of args) {
      expect(arg.description.trim(), `${tool.name}.${arg.name}: empty description`).not.toBe('')
    }
  })

  it.each(CORE_TOOLS)('%s declares the variables it publishes', (_name, tool) => {
    const produced = (tool.args ?? []).filter((arg) => arg.direction === 'out')
    expect(produced.length, `${tool.name}: no output variable declared`).toBeGreaterThan(0)
  })
})
