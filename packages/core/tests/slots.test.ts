import { describe, expect, it } from 'vitest'
import { definePipeline, defineTool, isPipeline } from '../src/dsl.js'
import { applyTemplate } from '../src/slots.js'
import type { Pipeline } from '../src/types.js'
import { registry } from '../src/uri.js'

registry.registerSource('tpltest', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'seed', meta: {} }
  },
}))
registry.registerTarget('tpltest', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write() {},
  async close() {},
}))

const tool = (name: string) =>
  defineTool({
    name,
    version: '1.0.0',
    description: `${name} test tool.`,
    invoke: async (env) => env,
  })

const hostTool = tool('host-tool')
const templateTool = tool('template-tool')

const hostPipeline = () =>
  definePipeline({ id: 'host' }).from('@book2').use(hostTool).to('@chapters') as Pipeline

const wrappingTemplate = () =>
  definePipeline({ id: 'tpl' })
    .from('tpltest://?branch=main&slot=main')
    .use(templateTool)
    .to('tpltest://?commit=on-close&slot=main') as Pipeline

describe('applyTemplate — non-bare holes', () => {
  it('injects the real endpoints as encoded inner params', () => {
    const result = applyTemplate(hostPipeline(), wrappingTemplate())

    expect(result.steps[0]).toEqual({
      type: 'source',
      config: { uri: 'tpltest://?branch=main&slot=main&inner=%40book2' },
    })
    expect(result.steps.at(-1)).toEqual({
      type: 'target',
      config: { uri: 'tpltest://?commit=on-close&slot=main&inner=%40chapters' },
    })
    expect(result.steps[1]?.type).toBe('tool')
    expect((result.steps[1]?.config.tool as { name: string }).name).toBe('host-tool')
    expect((result.steps[2]?.config.tool as { name: string }).name).toBe('template-tool')
  })

  it('keeps host id/retry/onError', () => {
    const host = definePipeline({
      id: 'host',
      retry: { max: 7, backoffMs: 5, strategy: 'linear' },
      onError: 'skip-item',
    })
      .from('@book2')
      .to('@chapters') as Pipeline

    const result = applyTemplate(host, wrappingTemplate())
    expect(result.id).toBe('host')
    expect(result.retry).toEqual({ max: 7, backoffMs: 5, strategy: 'linear' })
    expect(result.onError).toBe('skip-item')
  })

  it('prepends template interceptors to the host ones', () => {
    const template = definePipeline({ id: 'tpl' })
      .before(async (ex) => ex)
      .around(async (ex, _ctx, next) => next(ex))
      .from('tpltest://?slot=main')
      .to('tpltest://?slot=main') as Pipeline
    const host = definePipeline({ id: 'host' })
      .after(async (ex) => ex)
      .from('@book2')
      .to('@chapters') as Pipeline

    const result = applyTemplate(host, template)
    expect(result.interceptors?.map((interceptor) => interceptor.kind)).toEqual([
      'before',
      'around',
      'after',
    ])
  })

  it('splices template tail steps immediately before the host root target', () => {
    const result = applyTemplate(hostPipeline(), wrappingTemplate())
    expect(result.steps.map((step) => step.type)).toEqual(['source', 'tool', 'tool', 'target'])
  })
})

describe('applyTemplate — bare slot:// holes', () => {
  it('replaces the hole with the host URI itself', () => {
    const template = definePipeline({ id: 'bare' })
      .from('slot://?slot=main')
      .use(templateTool)
      .to('slot://?slot=main') as Pipeline

    const result = applyTemplate(hostPipeline(), template)
    expect(result.steps[0]).toEqual({ type: 'source', config: { uri: '@book2' } })
    expect(result.steps.at(-1)).toEqual({ type: 'target', config: { uri: '@chapters' } })
  })
})

describe('applyTemplate — slots', () => {
  it('uses the default slot ("main") and the defaultSlot option', () => {
    const template = definePipeline({ id: 'bare' }).from('slot://').to('slot://') as Pipeline
    const host = definePipeline({ id: 'host', defaultSlot: 'review' })
      .from('@book2')
      .to('@chapters') as Pipeline

    const result = applyTemplate(host, template, { defaultSlot: 'review' })
    expect(result.steps[0]?.config.uri).toBe('@book2')
  })

  it('fills a ?slot=review hole and strips the selector off the host endpoint', () => {
    const template = definePipeline({ id: 'review-tpl' })
      .use(templateTool)
      .to('tpltest://?slot=review') as Pipeline
    const host = definePipeline({ id: 'host' })
      .from('@book2')
      .use(hostTool)
      .to('@chapters?slot=review') as Pipeline

    const result = applyTemplate(host, template)
    expect(result.steps.map((step) => step.type)).toEqual(['source', 'tool', 'tool', 'target'])
    expect(result.steps.at(-1)?.config.uri).toBe('tpltest://?slot=review&inner=%40chapters')
  })

  it('applies several templates outermost-first', () => {
    const inner = definePipeline({ id: 'inner' })
      .from('tpltest://?tag=inner&slot=main')
      .use(tool('inner-tool'))
      .to('tpltest://?tag=inner-out&slot=main') as Pipeline
    const outer = definePipeline({ id: 'outer' })
      .from('tpltest://?tag=outer&slot=main')
      .use(tool('outer-tool'))
      .to('tpltest://?tag=outer-out&slot=main') as Pipeline

    const builder = definePipeline({ id: 'host' }, outer, inner)
      .from('@book2')
      .use(hostTool)
      .to('@chapters')

    const result = builder.build()
    const source = result.steps[0]?.config.uri as string
    expect(source.startsWith('tpltest://?tag=outer&slot=main&inner=')).toBe(true)
    expect(decodeURIComponent(source.split('inner=')[1] ?? '')).toContain('tag=inner')
    expect((result.steps.at(-1)?.config.uri as string).startsWith('tpltest://?tag=outer-out')).toBe(
      true,
    )
    expect((result.steps[2]?.config.tool as { name: string }).name).toBe('inner-tool')
    expect((result.steps[3]?.config.tool as { name: string }).name).toBe('outer-tool')
  })
})

describe('applyTemplate — definition-time errors', () => {
  it('rejects a template without a hole', () => {
    const template = definePipeline({ id: 'no-hole' })
      .from('tpltest://in')
      .to('tpltest://out') as Pipeline
    expect(() => applyTemplate(hostPipeline(), template)).toThrow(/declares no slot hole/)
  })

  it('rejects a host without a matching source', () => {
    const template = definePipeline({ id: 'tpl' })
      .from('tpltest://?slot=review')
      .use(templateTool)
      .to('tpltest://?slot=review') as Pipeline
    expect(() => applyTemplate(hostPipeline(), template)).toThrow(
      /source slot 'review'.*host 'host' has a source for slot 'main'/,
    )
  })

  it('rejects a host without a source or target for a declared slot', () => {
    const targetOnly = definePipeline({ id: 'no-end' }).tap(async () => {}) as Pipeline
    const template = definePipeline({ id: 'tpl' })
      .from('tpltest://?slot=main')
      .use(templateTool)
      .to('tpltest://?slot=main') as Pipeline
    expect(() => applyTemplate(targetOnly, template)).toThrow(
      /has no source for slot 'main'.*template 'tpl'/,
    )

    const sourceOnly = definePipeline({ id: 'no-target' }).from('@book2') as Pipeline
    expect(() => applyTemplate(sourceOnly, template)).toThrow(
      /has no target for slot 'main'.*template 'tpl'/,
    )
  })

  it('rejects slot:// in a pipe that has no template', () => {
    expect(() => definePipeline({ id: 'orphan' }).from('slot://?slot=main').steps).toThrow(
      /is a slot hole but no template was applied/,
    )
    expect(
      () => definePipeline({ id: 'orphan' }).from('@book2').to('slot://?slot=main').steps,
    ).toThrow(/no template was applied/)
  })

  it('rejects extra query params on a slot:// hole', () => {
    const template = definePipeline({ id: 'tpl' })
      .from('slot://?slot=main&via=git')
      .to('slot://?slot=main') as Pipeline
    expect(() => applyTemplate(hostPipeline(), template)).toThrow(
      /only accepts \?slot=<name> — found 'via'/,
    )
  })

  it('rejects path/host/fragment on a slot:// hole', () => {
    const template = definePipeline({ id: 'tpl' })
      .from('slot://chapters?slot=main')
      .to('slot://?slot=main') as Pipeline
    expect(() => applyTemplate(hostPipeline(), template)).toThrow(
      /slot:\/\/ holes take no host\/path\/fragment/,
    )
  })

  it('rejects non-pipeline arguments', () => {
    expect(() => applyTemplate(hostPipeline(), {} as unknown as Pipeline)).toThrow(
      /template must be an object with a string id and a steps array/,
    )
    expect(() => applyTemplate({} as unknown as Pipeline, wrappingTemplate())).toThrow(
      /host must be an object with a string id and a steps array/,
    )
  })
})

describe('applyTemplate — result shape', () => {
  it('is an ordinary Pipeline and never mutates its inputs', () => {
    const host = hostPipeline()
    const template = wrappingTemplate()
    const hostSteps = JSON.stringify(host.steps)
    const templateSteps = JSON.stringify(template.steps)

    const result = applyTemplate(host, template)
    expect(isPipeline(result)).toBe(true)
    expect(JSON.stringify(host.steps)).toBe(hostSteps)
    expect(JSON.stringify(template.steps)).toBe(templateSteps)
    expect(result.steps.every((step) => typeof step.type === 'string')).toBe(true)
    expect(result.steps.some((step) => String(step.config.uri ?? '').startsWith('slot://'))).toBe(
      false,
    )
  })

  it('materializes through the builder build()/finalize() path', () => {
    const builder = definePipeline({ id: 'host' }, wrappingTemplate())
      .from('@book2')
      .use(hostTool)
      .to('@chapters')

    expect(builder.build()).toEqual(builder.finalize())
    expect(builder.build().steps).toEqual(builder.steps)
    expect(builder.build().id).toBe('host')
  })
})
