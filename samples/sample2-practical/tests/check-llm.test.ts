import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BASE_ENV, SAMPLE_DIR, TSX_BIN } from './helpers.js'

/**
 * Copy of the script inputs plus a candidate-bearing `mt.local.json`, the operator file that
 * failed the merge gate. The copy stays under the sample so `tsx` and `@mt/*` resolve; the
 * script reads `import.meta.dirname`, so the copy's config wins. The candidate URL is dead, so
 * a run that honours the file exits non-zero - the invariant `BASE_ENV` must suppress.
 */
async function candidateLocalRoot(): Promise<string> {
  const root = await mkdtemp(join(SAMPLE_DIR, '.mt-check-llm-'))
  await cp(join(SAMPLE_DIR, 'check-llm.ts'), join(root, 'check-llm.ts'))
  await cp(join(SAMPLE_DIR, 'lib'), join(root, 'lib'), { recursive: true })
  await cp(join(SAMPLE_DIR, 'mt.json'), join(root, 'mt.json'))
  await writeFile(
    join(root, 'mt.local.json'),
    `${JSON.stringify({
      settings: {
        'llm.tool': 'router',
        'llm.model': 'particle-ai/particle-1:free',
        'llm.candidates.translate': [
          {
            tool: 'router',
            model: 'particle-ai/particle-1:free',
            baseUrl: 'http://127.0.0.1:9/v1',
          },
        ],
      },
    })}\n`,
    'utf-8',
  )
  return root
}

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

  it('stays offline when the operator local config carries candidates', async () => {
    const root = await candidateLocalRoot()
    try {
      const output = execFileSync(TSX_BIN, [join(root, 'check-llm.ts')], {
        cwd: root,
        encoding: 'utf-8',
        env: BASE_ENV,
        timeout: 30_000,
      })
      expect(output).toContain('backend: mock')
      expect(output).not.toContain('candidate=')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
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
