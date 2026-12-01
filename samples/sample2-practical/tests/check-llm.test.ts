import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BASE_ENV, SAMPLE_DIR, TSX_BIN } from './helpers.js'

describe('check-llm', () => {
  it('prints the mock backend without touching the network', () => {
    const output = execFileSync(TSX_BIN, ['check-llm.ts'], {
      cwd: SAMPLE_DIR,
      encoding: 'utf-8',
      env: { ...BASE_ENV, MT_LLM_TOOL: 'mock' },
      timeout: 30_000,
    })
    expect(output).toContain('backend: mock')
    expect(output).not.toContain('candidate=')
  })

  it('lists configured candidates and fails honestly when one is unreachable', () => {
    let output = ''
    let code = 0
    try {
      output = execFileSync(TSX_BIN, ['check-llm.ts'], {
        cwd: SAMPLE_DIR,
        encoding: 'utf-8',
        env: {
          ...BASE_ENV,
          MT_LLM_TOOL: 'mock',
          MT_CANDIDATES_JSON: JSON.stringify({
            translate: [
              {
                tool: 'ollama',
                model: 'machinum:4b',
                baseUrl: 'http://127.0.0.1:9/v1',
                use: 'vault://ollama-loop',
              },
            ],
          }),
        },
        timeout: 30_000,
      })
    } catch (err) {
      const failure = err as { status?: number; stdout?: string }
      code = failure.status ?? -1
      output = failure.stdout ?? ''
    }
    expect(code).toBe(1)
    expect(output).toContain('stage=translate candidate=0 tool=ollama model=machinum:4b')
    expect(output).toContain('reachable=no')
    expect(output).toContain('FAIL')
  })

  it('rejects a malformed candidates config, naming the stage and index', () => {
    let output = ''
    let code = 0
    try {
      output = execFileSync(TSX_BIN, ['check-llm.ts'], {
        cwd: SAMPLE_DIR,
        encoding: 'utf-8',
        env: {
          ...BASE_ENV,
          MT_LLM_TOOL: 'mock',
          MT_CANDIDATES_JSON: JSON.stringify({ translate: [{ tool: 'x' }] }),
        },
        timeout: 30_000,
      })
    } catch (err) {
      const failure = err as { status?: number; stderr?: string; stdout?: string }
      code = failure.status ?? -1
      output = `${failure.stdout ?? ''}${failure.stderr ?? ''}`
    }
    expect(code).toBe(1)
    expect(output).toContain("candidates.translate[0]: tool 'x' is not router|ollama")
  })
})
