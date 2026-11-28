import {
  type MetricsEvent,
  type MetricsRecorder,
  StageError,
  type ToolContext,
  createExchange,
  defineStage,
  getVariable,
} from '@mt/core'
import { describe, expect, it } from 'vitest'
import { chapterValidator } from './chapter-validator.js'
import { LineParityError, lintLineParity } from './line-parity-linter.js'
import { runToolStages } from './stage-chain.js'
import { type ProofreadReport, buildProofreadReport, statProofread } from './stat-proofread.js'

/** Minimal recorder + context: the chain only ever reads `ctx.run.metrics` and the ids. */
function instrumented(stepId = 'tool-chapter-validator-1') {
  const events: MetricsEvent[] = []
  const recorder: MetricsRecorder = {
    runId: 'run-1',
    record: (event) => {
      events.push(event)
    },
    close: async () => {},
  }
  const ctx = {
    run: { runId: 'run-1', pipelineId: 'pipe-1', metrics: recorder },
    step: { stepId },
  } as unknown as ToolContext
  const paths = () => events.map((event) => (event.stagePath ?? []).join('/'))
  return { ctx, events, paths }
}

describe('verification stage chains', () => {
  it('runs the chapter-validator checks as named stages, in order', async () => {
    const { ctx, events, paths } = instrumented()
    const env = createExchange('# Title\n\nSome english body text.\n')

    const out = await chapterValidator.invoke(env, ctx)

    expect(paths()).toEqual([
      'chapter-validator/frontmatter',
      'chapter-validator/h1',
      'chapter-validator/headings',
      'chapter-validator/code-blocks',
      'chapter-validator/links',
      'chapter-validator/duplicates',
      'chapter-validator/report',
    ])
    expect(getVariable<boolean>(out, 'valid')).toBe(true)
    expect(getVariable<string[]>(out, 'errors')).toEqual([])
    expect(events.every((event) => event.stepType === 'stage')).toBe(true)
    expect(events.every((event) => event.outcome === 'ok')).toBe(true)
    expect(events.every((event) => event.toolName === 'chapter-validator')).toBe(true)
    expect(events[0]?.stepName).toBe('tool-chapter-validator-1')
    expect(events[0]?.exchangeId).toBe(env.id)
  })

  it('reports every failed check of a broken chapter', async () => {
    const env = createExchange('## Two\n\n#### Four\n\n```\ncode\n```\n\n[link][]\n')

    const out = await chapterValidator.invoke(env, {} as ToolContext)

    expect(getVariable<boolean>(out, 'valid')).toBe(false)
    expect(getVariable<string[]>(out, 'errors')).toEqual([
      'Failed to parse chapter markdown: no h1 title found',
      'Missing H1 heading — chapter must start with a level-1 heading (# Title)',
      expect.stringContaining('Heading level skip: H2 → H4'),
      'Code block at line 5 is missing a language tag',
      'Broken link reference: "[link]" has an empty target',
    ])
  })

  it('reports a repeated paragraph as a structure error', async () => {
    const paragraph = 'The harbour was quiet and the boats were already out on the water.'
    const env = createExchange(`# Title\n\n${paragraph}\n\n${paragraph}\n`)

    const out = await chapterValidator.invoke(env, {} as ToolContext)

    expect(getVariable<boolean>(out, 'valid')).toBe(false)
    expect(getVariable<string[]>(out, 'errors')).toEqual([
      expect.stringContaining('Duplicate paragraph'),
    ])
  })

  it('ignores short repeated dialogue beats', async () => {
    const env = createExchange('# Title\n\n"Yes."\n\n"Yes."\n')

    const out = await chapterValidator.invoke(env, {} as ToolContext)

    expect(getVariable<boolean>(out, 'valid')).toBe(true)
  })

  it('attributes an unexpected stage failure to the stage that threw', async () => {
    const { ctx, events, paths } = instrumented('tool-x-1')
    const boom = defineStage('boom', (value: number) => {
      throw new Error(`kaput at ${value}`)
    })

    const error = await runToolStages<number, number>({ ctx, toolName: 'x' }, 'x', 1, boom).catch(
      (err: unknown) => err,
    )

    expect(error).toBeInstanceOf(StageError)
    expect((error as StageError).stage).toBe('boom')
    expect((error as StageError).message).toBe("Stage 'x/boom' failed: kaput at 1")
    expect(paths()).toEqual(['x/boom'])
    expect(events[0]?.outcome).toBe('error')
    expect(events[0]?.errorMessage).toContain('kaput at 1')
  })

  it('rethrows a domain error unchanged so retry policy and feedback survive', async () => {
    const { ctx, events, paths } = instrumented('tool-y-1')
    const report = lintLineParity('one\ntwo\n', 'eins\n')
    const throwing = defineStage('parity', (): never => {
      throw new LineParityError(report)
    })

    const error = await runToolStages<number, never>(
      { ctx, toolName: 'y', exchangeId: 'ex-1' },
      'y',
      1,
      throwing,
    ).catch((err: unknown) => err)

    expect(error).toBeInstanceOf(LineParityError)
    expect((error as LineParityError).report).toBe(report)
    expect((error as LineParityError).retryable).toBe(true)
    expect((error as LineParityError).feedback).toContain('Cyrillic ratio')
    expect(paths()).toEqual(['y/parity'])
    expect(events[0]?.outcome).toBe('error')
  })

  it('runs unchanged when the run has no metrics recorder', async () => {
    const plain = {} as ToolContext
    const out = await runToolStages<number, string>(
      { ctx: plain, toolName: 'z' },
      'z',
      2,
      defineStage('double', (value: number) => `v${value * 2}`),
    )

    expect(out).toBe('v4')
  })

  it('measures stat-proofread as terms/shares/report, identical to the pure builder', async () => {
    const text = 'The tribunal crossed the Aldric sea with a great deal of Latin filler.'
    const { ctx, paths } = instrumented('tool-stat-proofread-1')

    const out = await statProofread.invoke(createExchange(text), ctx)

    expect(paths()).toEqual([
      'stat-proofread/terms',
      'stat-proofread/shares',
      'stat-proofread/report',
    ])
    expect(getVariable<ProofreadReport>(out, 'proofread')).toEqual(buildProofreadReport(text))
  })
})
