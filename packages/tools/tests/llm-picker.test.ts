import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { ToolContext } from '@mt/core'
import { createExchange, itemOf, toExchange } from '@mt/core'
import { mockLlmCall } from '../src/core/llm-gate.js'
import { pickLlmTool, readCandidates, readLlmConfig } from '../src/core/llm-picker.js'

const ctx = { run: { global: {} } } as unknown as ToolContext

function configFile(settings: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-llm-picker-'))
  const path = join(dir, 'mt.json')
  writeFileSync(path, JSON.stringify({ settings }), 'utf-8')
  return path
}

describe('readLlmConfig', () => {
  it('falls back to the offline mock backend', () => {
    expect(readLlmConfig({})).toEqual({ tool: 'mock', model: 'mock' })
  })

  it('reads the backend and the model from the env', () => {
    expect(readLlmConfig({ MT_LLM_TOOL: 'ollama', MT_LLM_MODEL: 'llama3.1' })).toEqual({
      tool: 'ollama',
      model: 'llama3.1',
    })
  })

  it('falls back to the backend default model', () => {
    expect(readLlmConfig({ MT_LLM_TOOL: 'ollama' })).toEqual({
      tool: 'ollama',
      model: 'gemma4:latest',
    })
    expect(readLlmConfig({ MT_LLM_TOOL: 'openrouter-free' })).toEqual({
      tool: 'openrouter-free',
      model: 'openrouter/free',
    })
  })

  it('reads the backend and the model from mt.json settings', () => {
    const path = configFile({ 'llm.tool': 'router', 'llm.model': 'my/model' })
    expect(readLlmConfig({}, path)).toEqual({ tool: 'router', model: 'my/model' })
  })

  it('lets the env win over mt.json', () => {
    const path = configFile({ 'llm.tool': 'router', 'llm.model': 'my/model' })
    expect(readLlmConfig({ MT_LLM_TOOL: 'ollama', MT_LLM_MODEL: 'other/model' }, path)).toEqual({
      tool: 'ollama',
      model: 'other/model',
    })
  })

  it('reads settings from a local file pulled in by mt.json imports (local wins)', () => {
    const path = configFile({ 'llm.tool': 'mock', 'llm.model': 'committed' })
    const dir = dirname(path)
    writeFileSync(
      path,
      JSON.stringify({
        imports: ['./mt.local.json'],
        settings: { 'llm.tool': 'mock', 'llm.model': 'committed' },
      }),
      'utf-8',
    )
    writeFileSync(
      join(dir, 'mt.local.json'),
      JSON.stringify({ settings: { 'llm.tool': 'ollama', 'llm.model': 'local:model' } }),
      'utf-8',
    )
    expect(readLlmConfig({}, path)).toEqual({ tool: 'ollama', model: 'local:model' })
  })

  it('rejects an unknown backend', () => {
    expect(() => readLlmConfig({ MT_LLM_TOOL: 'nope' })).toThrow(/MT_LLM_TOOL/)
  })
})

describe('readCandidates', () => {
  it('is an empty list when the key is absent', () => {
    expect(readCandidates('translate', {}, configFile({}))).toEqual([])
  })

  it('reads candidates from mt.json settings', () => {
    const path = configFile({
      'llm.candidates.translate': [
        { tool: 'router', model: 'particle-ai/particle-1:free', use: 'vault://openrouter-loop/x' },
        { tool: 'ollama', model: 'machinum:4b', baseUrl: 'http://gpu-host:11434/v1' },
      ],
    })
    expect(readCandidates('translate', {}, path)).toEqual([
      {
        id: 'router/particle-ai/particle-1:free',
        provider: 'router',
        model: 'particle-ai/particle-1:free',
        use: 'vault://openrouter-loop/x',
      },
      {
        id: 'ollama/machinum:4b',
        provider: 'ollama',
        model: 'machinum:4b',
        baseUrl: 'http://gpu-host:11434/v1',
      },
    ])
  })

  it('reads candidates from a local file pulled in by mt.json imports', () => {
    const path = configFile({})
    writeFileSync(path, JSON.stringify({ imports: ['./mt.local.json'], settings: {} }), 'utf-8')
    writeFileSync(
      join(dirname(path), 'mt.local.json'),
      JSON.stringify({
        settings: { 'llm.candidates.summary': [{ tool: 'ollama', model: 'local:model' }] },
      }),
      'utf-8',
    )
    expect(readCandidates('summary', {}, path)).toEqual([
      { id: 'ollama/local:model', provider: 'ollama', model: 'local:model' },
    ])
  })

  it('lets MT_CANDIDATES_JSON win over the file', () => {
    const path = configFile({
      'llm.candidates.translate': [{ tool: 'ollama', model: 'from-file:1' }],
    })
    const env = {
      MT_CANDIDATES_JSON: JSON.stringify({
        translate: [{ tool: 'ollama', model: 'from-env:1' }],
      }),
    }
    expect(readCandidates('translate', env, path)).toEqual([
      { id: 'ollama/from-env:1', provider: 'ollama', model: 'from-env:1' },
    ])
    // a stage missing from the env override has no candidates (the file is not consulted)
    expect(readCandidates('summary', env, path)).toEqual([])
  })

  it('rejects a non-array value, naming the stage', () => {
    const path = configFile({ 'llm.candidates.translate': 'nope' })
    expect(() => readCandidates('translate', {}, path)).toThrow(/candidates\.translate/)
  })

  it('rejects an unknown tool, naming the stage and the array index', () => {
    const path = configFile({
      'llm.candidates.translate': [
        { tool: 'ollama', model: 'ok:1' },
        { tool: 'x', model: 'bad:1' },
      ],
    })
    expect(() => readCandidates('translate', {}, path)).toThrow(
      /candidates\.translate\[1\]: tool 'x' is not router\|ollama/,
    )
  })

  it('rejects inline credentials', () => {
    const path = configFile({
      'llm.candidates.translate': [{ tool: 'router', model: 'm:free', apiKey: 'sk-...' }],
    })
    expect(() => readCandidates('translate', {}, path)).toThrow(/candidates\.translate\[0\]/)
  })

  it('refuses a paid router model unless MT_ALLOW_PAID=1', () => {
    const path = configFile({
      'llm.candidates.translate': [{ tool: 'router', model: 'openai/gpt-4o' }],
    })
    expect(() => readCandidates('translate', {}, path)).toThrow(
      /candidates\.translate\[0\]: refusing paid model 'openai\/gpt-4o'/,
    )
    expect(readCandidates('translate', { MT_ALLOW_PAID: '1' }, path)[0]?.model).toBe(
      'openai/gpt-4o',
    )
  })

  it('does not apply the paid guard to ollama (local server)', () => {
    const path = configFile({
      'llm.candidates.translate': [{ tool: 'ollama', model: 'machinum:4b' }],
    })
    expect(readCandidates('translate', {}, path)).toHaveLength(1)
  })

  it('rejects invalid MT_CANDIDATES_JSON', () => {
    expect(() => readCandidates('translate', { MT_CANDIDATES_JSON: '{' })).toThrow(
      /MT_CANDIDATES_JSON: invalid JSON/,
    )
  })
})

describe('pickLlmTool', () => {
  it('picks the ollama gate for MT_LLM_TOOL=ollama', () => {
    const choice = pickLlmTool({ env: { MT_LLM_TOOL: 'ollama' } })
    expect(choice.tool).toBe('ollama')
    expect(choice.gate.name).toBe('ollama')
    expect(choice.model).toBe('gemma4:latest')
  })

  it('picks the openrouter-free gate for MT_LLM_TOOL=openrouter-free', () => {
    const choice = pickLlmTool({ env: { MT_LLM_TOOL: 'openrouter-free' } })
    expect(choice.gate.name).toBe('openrouter-free')
  })

  it('picks the openrouter-pool gate for MT_LLM_TOOL=openrouter-pool', () => {
    const choice = pickLlmTool({ env: { MT_LLM_TOOL: 'openrouter-pool' } })
    expect(choice.gate.name).toBe('openrouter-pool')
  })

  it('answers through the mock backend without touching the network', async () => {
    const choice = pickLlmTool({ env: {}, mockSource: ['mock-answer'] })
    const res = await choice.gate.invoke(
      createExchange(
        { messages: [{ role: 'user', content: 'hi' }] },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(res).content).toBe('mock-answer')
    expect(itemOf(res).model).toBe('mock')
  })

  it('translates through the picked backend', async () => {
    const choice = pickLlmTool({ env: {}, mockSource: ['mock-translation'] })
    const res = await choice.translate.invoke(
      createExchange(
        { text: 'hello', targetLang: 'ru' },
        { id: 'ex-test', meta: {}, variables: [] },
      ),
      ctx,
    )
    expect(itemOf(res).translatedText).toBe('mock-translation')
  })

  it('routes the schema-doc tools through the picked backend', async () => {
    const choice = pickLlmTool({ env: {}, mockSource: ['mock-summary'] })
    const res = await choice.schemaCall(
      { messages: [{ role: 'user', content: 'summarise this' }] },
      ctx,
    )
    expect(res.content).toBe('mock-summary')
    expect(res.model).toBe('mock')
  })
})

describe('llm.use vault refs', () => {
  const vctx = {
    run: {
      global: {
        env: { MT_OLLAMA_MODEL: '', MT_OLLAMA_URL: '' },
        vault: {
          version: 1,
          entries: {
            gpu: { provider: 'ollama', baseUrl: 'http://vault-host:1/v1', defaultModel: 'llama3' },
            or: {
              provider: 'openrouter',
              apiKeys: ['fake-key-aaaa'],
              defaultModel: 'openai/gpt-4o-mini',
            },
          },
        },
      },
    },
  } as unknown as ToolContext

  function localConfig(localSettings: Record<string, unknown>): string {
    const dir = mkdtempSync(join(tmpdir(), 'mt-llm-picker-local-'))
    writeFileSync(
      join(dir, 'mt.json'),
      JSON.stringify({ imports: ['./mt.local.json'], settings: { 'llm.tool': 'mock' } }),
      'utf-8',
    )
    writeFileSync(join(dir, 'mt.local.json'), JSON.stringify({ settings: localSettings }), 'utf-8')
    return join(dir, 'mt.json')
  }

  it('MT_LLM_USE is read from env; settings llm.use from mt.json; env wins', () => {
    expect(readLlmConfig({ MT_LLM_TOOL: 'ollama', MT_LLM_USE: 'vault://gpu/qwen3:8b' })).toEqual({
      tool: 'ollama',
      model: 'qwen3:8b',
      use: 'vault://gpu/qwen3:8b',
    })
    const path = configFile({ 'llm.tool': 'ollama', 'llm.use': '@vault/gpu' })
    expect(readLlmConfig({}, path)).toMatchObject({ use: '@vault/gpu' })
    expect(readLlmConfig({ MT_LLM_USE: 'vault://other' }, path)).toMatchObject({
      use: 'vault://other',
    })
  })

  it('passes the ref to the chosen tool; the vault model is not defeated by the picker pin', async () => {
    const llm = pickLlmTool({ env: { MT_LLM_TOOL: 'ollama', MT_LLM_USE: 'vault://gpu' } })
    const mock = mockLlmCall(['ok'])
    await llm.gate
      .with({ call: mock })
      .invoke(createExchange({ prompt: 'hi' }, { id: 'ex-test', meta: {}, variables: [] }), vctx)
    expect(mock.calls[0]?.model).toBe('llama3')
  })

  it('explicit MT_LLM_MODEL still beats the vault model', async () => {
    const llm = pickLlmTool({
      env: { MT_LLM_TOOL: 'ollama', MT_LLM_USE: 'vault://gpu', MT_LLM_MODEL: 'pinned' },
    })
    const mock = mockLlmCall(['ok'])
    await llm.gate
      .with({ call: mock })
      .invoke(createExchange({ prompt: 'hi' }, { id: 'ex-test', meta: {}, variables: [] }), vctx)
    expect(mock.calls[0]?.model).toBe('pinned')
  })

  it('a settings llm.use whose provider matches the picked backend still applies', async () => {
    const llm = pickLlmTool({
      env: { MT_LLM_TOOL: 'ollama' },
      configPath: localConfig({ 'llm.use': 'vault://gpu' }),
    })
    const mock = mockLlmCall(['ok'])
    await llm.gate
      .with({ call: mock })
      .invoke(toExchange({ id: 'ex-test', item: { prompt: 'hi' }, meta: {} }), vctx)
    expect(mock.calls[0]?.model).toBe('llama3')
  })

  it('a paid llm.use in mt.local.json cannot silently outrank MT_LLM_TOOL', async () => {
    const llm = pickLlmTool({
      env: { MT_LLM_TOOL: 'ollama' },
      configPath: localConfig({ 'llm.use': 'vault://or' }),
    })
    const mock = mockLlmCall(['paid answer'])
    await expect(
      llm.gate
        .with({ call: mock })
        .invoke(toExchange({ id: 'ex-test', item: { prompt: 'hi' }, meta: {} }), vctx),
    ).rejects.toThrow(/vault:\/\/or.*'openrouter'.*'ollama'/)
    expect(mock.calls).toHaveLength(0)
  })
})
