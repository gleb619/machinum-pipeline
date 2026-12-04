import { describe, expect, it, vi } from 'vitest'
import { type ExecFileFn, parseExplanation, runExplain } from '../src/explain-command'

const MODEL = {
  schemaVersion: 1,
  file: 'pipelines/basic.ts',
  runnable: {
    kind: 'pipeline',
    id: 'basic',
    pipelines: [{ id: 'basic', steps: [] }],
  },
}

describe('runExplain', () => {
  it('invokes mt explain --json in the workspace and parses the model', async () => {
    const exec = vi.fn<ExecFileFn>(async () => ({ stdout: JSON.stringify(MODEL), stderr: '' }))

    const model = await runExplain({
      cliPath: '/usr/local/bin/mt',
      cwd: '/repo',
      pipelineFile: '/repo/pipelines/basic.ts',
      exec,
    })

    expect(model.runnable.id).toBe('basic')
    expect(exec).toHaveBeenCalledWith(
      '/usr/local/bin/mt',
      ['explain', '/repo/pipelines/basic.ts', '--json'],
      { cwd: '/repo', maxBuffer: 16 * 1024 * 1024 },
    )
  })

  it('passes a named export through --pipeline', async () => {
    const exec = vi.fn<ExecFileFn>(async () => ({ stdout: JSON.stringify(MODEL), stderr: '' }))

    await runExplain({
      cliPath: 'mt',
      cwd: '/repo',
      pipelineFile: 'pipelines/basic.ts',
      pipelineName: 'translate',
      exec,
    })

    expect(exec.mock.calls[0]?.[1]).toEqual([
      'explain',
      'pipelines/basic.ts',
      '--json',
      '--pipeline',
      'translate',
    ])
  })
})

describe('parseExplanation', () => {
  it('keeps the JSON object when the pipeline module prints on import', () => {
    const raw = `loading env...\n${JSON.stringify(MODEL)}\n`
    expect(parseExplanation(raw).runnable.pipelines).toHaveLength(1)
  })

  it('rejects output with no JSON object', () => {
    expect(() => parseExplanation('boom')).toThrow('no JSON')
  })

  it('rejects malformed JSON', () => {
    expect(() => parseExplanation('{ not json }')).toThrow('malformed JSON')
  })

  it('rejects a model without pipelines', () => {
    expect(() => parseExplanation('{"runnable":{}}')).toThrow('no pipelines')
  })
})
