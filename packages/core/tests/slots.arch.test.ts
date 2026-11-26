import { describe, expect, it } from 'vitest'
import {
  PipelineBuilder,
  applyTemplate,
  definePipeline,
  defineTool,
  isPipeline,
} from '../src/index.js'
import type { Pipeline } from '../src/types.js'
import { registry } from '../src/uri.js'

registry.registerSource('slotarch', (uri) => ({
  uri: uri.raw,
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'seed', meta: {} }
  },
}))
registry.registerTarget('slotarch', (uri) => ({
  uri: uri.raw,
  async open() {},
  async write() {},
  async close() {},
}))

const tool = (name: string) =>
  defineTool({
    name,
    version: '1.0.0',
    description: `${name} architectural test tool.`,
    invoke: async (env) => env,
  })

const template = () =>
  definePipeline({ id: 'tpl' })
    .from('slotarch://?slot=main')
    .use(tool('tpl-tool'))
    .to('slotarch://?slot=main') as Pipeline

const host = () =>
  definePipeline({ id: 'host' }).from('@book2').use(tool('host-tool')).to('@chapters') as Pipeline

describe('Slot templates — architectural contract', () => {
  it('applyTemplate is part of the public @mt/core API', () => {
    expect(typeof applyTemplate).toBe('function')
    expect(applyTemplate.length).toBeGreaterThanOrEqual(2)
  })

  it('the interpreter is pure and definition-time: no run, no registry lookup of host aliases', () => {
    const templatePipeline = template()
    const hostPipeline = host()
    const before = JSON.stringify(hostPipeline.steps)

    // '@book2' is an unresolvable alias here — applying a template never expands it.
    const result = applyTemplate(hostPipeline, templatePipeline)
    expect(JSON.stringify(hostPipeline.steps)).toBe(before)
    expect(result).not.toBe(hostPipeline)
    expect(result).not.toBe(templatePipeline)
    expect(result.steps[0]?.config.uri).toBe('slotarch://?slot=main&inner=%40book2')
  })

  it('produces an ordinary Pipeline: id, retry, onError, steps, no slot:// left', () => {
    const result = applyTemplate(host(), template())

    expect(typeof result.id).toBe('string')
    expect(result.retry).toMatchObject({ max: expect.any(Number) })
    expect(result.onError).toBe('fail-run')
    expect(Array.isArray(result.steps)).toBe(true)
    expect(isPipeline(result)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('slot://')
  })

  it('composes with the existing DSL: the result is a valid nested pipeline', () => {
    const result = applyTemplate(host(), template())
    const minimal = definePipeline({ id: 'minimal' }).from('@other').to('@out') as Pipeline

    expect(isPipeline(minimal)).toBe(true)
    expect(() => applyTemplate(result, minimal)).toThrow(/declares no slot hole/)
  })

  it('definePipeline stays backward compatible with one argument', () => {
    const plain = definePipeline({ id: 'plain' }).from('@book2').to('@chapters')
    expect(plain).toBeInstanceOf(PipelineBuilder)
    expect(plain.steps.map((step) => step.type)).toEqual(['source', 'target'])
  })

  it('definePipeline rejects a non-pipeline template at definition time', () => {
    expect(() => definePipeline({ id: 'bad' }, {} as unknown as Pipeline)).toThrow(
      /templates\[0\] must be an object with a string id and a steps array/,
    )
  })

  it('templates are applied in order with the first outermost', () => {
    const first = definePipeline({ id: 'first' })
      .from('slotarch://?tag=first&slot=main')
      .to('slotarch://?tag=first&slot=main') as Pipeline
    const second = definePipeline({ id: 'second' })
      .from('slotarch://?tag=second&slot=main')
      .to('slotarch://?tag=second&slot=main') as Pipeline

    const result = definePipeline({ id: 'host' }, first, second)
      .from('@book2')
      .to('@chapters')
      .build()

    expect(result.steps[0]?.config.uri).toMatch(/^slotarch:\/\/\?tag=first&slot=main&inner=/)
    expect(decodeURIComponent(result.steps[0]?.config.uri as string)).toContain('tag=second')
  })

  it('errors are definition-time TypeErrors naming the slots', () => {
    const review = definePipeline({ id: 'review' })
      .from('slotarch://?slot=review')
      .to('slotarch://?slot=review') as Pipeline

    expect(() => applyTemplate(host(), review)).toThrow(TypeError)
    expect(() => applyTemplate(host(), review)).toThrow(/slot 'review'/)
    expect(() => applyTemplate(host(), review)).toThrow(/'main'/)
  })
})
