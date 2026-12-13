import { StageError, createExchange, getVariable, itemOf } from '@mt/core'
import type {
  Exchange,
  StageAfterInterceptor,
  StageBeforeInterceptor,
  StageResultEvent,
  ToolContext,
} from '@mt/core'
import { describe, expect, it } from 'vitest'

import { toolStageChain } from '../src/core/stage-chain.js'
import {
  type ChapterDocToolInput,
  chapterDocBuildStages,
  chapterDocEmitStages,
} from '../src/modification/chapter-doc.js'

type MdOut = { name: string; subdir: string; filename: string; content: string }
type DocRef = { chapter: { title: string } }

/**
 * The chains are built per invoke, so a test builds its own chain, registers its own
 * interceptors and drives it directly: interceptors live on the chain object.
 */
function buildChain(ctx?: ToolContext) {
  return toolStageChain<Exchange<ChapterDocToolInput>, Exchange<string>, ToolContext>(
    'chapter-doc-build',
    ctx,
    'env-build',
    ...chapterDocBuildStages,
  )
}

function emitChain(ctx?: ToolContext) {
  return toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
    'chapter-doc-emit',
    ctx,
    'env-emit',
    ...chapterDocEmitStages,
  )
}

/**
 * A recorder returns `undefined`, so it never replaces a stage's input or output.
 */
function recorder() {
  const order: string[] = []
  const events: StageResultEvent[] = []
  const before: StageBeforeInterceptor = {
    kind: 'before',
    fn: (event) => {
      order.push(`before:${event.stage}`)
    },
  }
  const after: StageAfterInterceptor = {
    kind: 'after',
    fn: (event) => {
      order.push(`after:${event.stage}`)
      events.push(event as StageResultEvent)
    },
  }
  return {
    order,
    events,
    install: (chain: { intercept(i: StageBeforeInterceptor | StageAfterInterceptor): unknown }) => {
      chain.intercept(before)
      chain.intercept(after)
    },
  }
}

describe('chapter-doc build stage chain', () => {
  it('exposes the named stages in execution order', () => {
    const chain = buildChain()
    expect(chain.name).toBe('chapter-doc-build')
    expect(chain.stages.map((stage) => stage.name)).toEqual([
      'frontmatter',
      'build',
      'serialize',
      'record',
    ])
  })

  it('fires one interception per stage, in order', async () => {
    const rec = recorder()
    const chain = buildChain()
    rec.install(chain)

    const result = await chain(
      createExchange({ title: 'Staged', body: 'Body text.', number: 3 }, { id: 'st-1' }),
      {} as ToolContext,
    )

    expect(rec.order).toEqual([
      'before:frontmatter',
      'after:frontmatter',
      'before:build',
      'after:build',
      'before:serialize',
      'after:serialize',
      'before:record',
      'after:record',
    ])
    expect(itemOf(result)).toContain('# Staged')
    expect(itemOf(result)).toContain('number: 3')
  })

  it('carries chain, path, index, ctx and timing in the hook payload', async () => {
    const rec = recorder()
    const ctx = { run: { logger: { info: () => {} } } } as unknown as ToolContext
    const chain = buildChain(ctx)
    rec.install(chain)

    await chain(createExchange({ title: 'Meta', body: 'Text.' }), ctx)

    expect(rec.events).toHaveLength(4)
    rec.events.forEach((event, index) => {
      expect(event.chain).toBe('chapter-doc-build')
      expect(event.path).toEqual(['chapter-doc-build'])
      expect(event.index).toBe(index)
      expect(event.ctx).toBe(ctx)
      expect(event.outcome).toBe('ok')
      expect(event.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(typeof event.durationMs).toBe('number')
      expect(event.durationMs).toBeGreaterThanOrEqual(0)
    })
  })

  it('hands the raw stage output to the interceptor, so a metric can read the doc mid-chain', async () => {
    const rec = recorder()
    const chain = buildChain()
    rec.install(chain)

    await chain(
      createExchange(
        { title: 'Refs', body: 'Para one.\n\nPara two.' },
        { meta: { chapterNum: 7 } },
      ),
      {} as ToolContext,
    )

    const byStage = new Map(rec.events.map((event) => [event.stage, event]))
    const fields = byStage.get('frontmatter')?.output as { number: number | undefined }
    expect(fields.number).toBe(7)
    const built = byStage.get('build')?.output as { doc: DocRef }
    expect(built.doc.chapter.title).toBe('Refs')
    const serialized = byStage.get('serialize')?.output as { markdown: string }
    expect(serialized.markdown).toContain('number: 7')
    const recorded = getVariable<DocRef>(
      byStage.get('record')?.output as ReturnType<typeof createExchange<string>>,
      'chapterDoc',
    )
    expect(recorded?.chapter.title).toBe('Refs')
  })

  it('lets a `before` interceptor observe the exchange the chain received', async () => {
    const seen: unknown[] = []
    const chain = buildChain()
    chain.intercept({
      kind: 'before',
      fn: (event) => {
        // The first stage's input IS the incoming exchange; later stages see the state object.
        if (event.stage === 'frontmatter') seen.push((event.input as { id: string }).id)
      },
    })

    await chain(createExchange({ title: 'Seen', body: 'x' }, { id: 'env-42' }), {} as ToolContext)
    expect(seen).toEqual(['env-42'])
  })
})

describe('chapter-doc emit stage chain', () => {
  it('exposes the named stages in execution order', () => {
    const chain = emitChain()
    expect(chain.name).toBe('chapter-doc-emit')
    expect(chain.stages.map((stage) => stage.name)).toEqual(['target', 'intent'])
  })

  it('fires per stage and reports the mdOutputs intent of the last stage', async () => {
    const rec = recorder()
    const chain = emitChain()
    rec.install(chain)

    const env = createExchange('# Chapter\n\nBody.', { meta: { chapterNum: 4 } })
    const result = await chain(env, {} as ToolContext)

    expect(rec.order).toEqual(['before:target', 'after:target', 'before:intent', 'after:intent'])
    expect(rec.events.map((event) => event.index)).toEqual([0, 1])
    expect(getVariable<MdOut[]>(result, 'mdOutputs')).toEqual([
      { name: 'chapter', subdir: '', filename: 'chapter4.md', content: '# Chapter\n\nBody.' },
    ])
    const intent = rec.events[1] as StageResultEvent
    expect(getVariable<MdOut[]>(intent.output as typeof result, 'mdOutputs')?.[0]?.filename).toBe(
      'chapter4.md',
    )
  })

  it('is a no-op (still intercepted) when meta carries no chapter number', async () => {
    const rec = recorder()
    const chain = emitChain()
    rec.install(chain)

    const env = createExchange('Body.')
    const result = await chain(env, {} as ToolContext)

    expect(result).toBe(env)
    expect(rec.order).toEqual(['before:target', 'after:target', 'before:intent', 'after:intent'])
    expect(getVariable(result, 'mdOutputs')).toBeUndefined()
  })

  it('attributes a stage failure to the stage that threw', async () => {
    const env = createExchange('Body.', { meta: { chapterNum: null } })
    const failure = await emitChain()(env, {} as ToolContext).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(StageError)
    const stageError = failure as StageError
    expect(stageError.chain).toBe('chapter-doc-emit')
    expect(stageError.stage).toBe('target')
    expect(stageError.index).toBe(0)
    expect(stageError.path).toEqual(['chapter-doc-emit'])
    expect(stageError.message).toContain('no chapter number known')
    expect((stageError.cause as Error).message).toContain('no chapter number known')
  })
})
