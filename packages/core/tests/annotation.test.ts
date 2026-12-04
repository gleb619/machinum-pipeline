import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ANNOTATION_FACTORIES,
  ANNOTATION_KINDS,
  annotate,
  annotationOf,
  annotationsOf,
  category,
  decorate,
  filter,
  findAnnotation,
  isAnnotated,
  listAnnotations,
  resetAnnotationRegistry,
  tool,
  useCase,
  waypoint,
} from '../src/annotation.js'
import { defineTool } from '../src/dsl.js'

describe('annotations', () => {
  beforeEach(() => {
    resetAnnotationRegistry()
  })

  it('exposes the sealed kinds', () => {
    expect(ANNOTATION_KINDS).toEqual(['tool', 'waypoint', 'useCase', 'category', 'filter'])
    expect(Object.isFrozen(ANNOTATION_KINDS)).toBe(true)
    expect(Object.isFrozen(ANNOTATION_FACTORIES)).toBe(true)
    expect(Object.keys(ANNOTATION_FACTORIES)).toEqual([
      'tool',
      'waypoint',
      'useCase',
      'category',
      'filter',
    ])
  })

  it('keeps the module docstring closed-set list in sync with ANNOTATION_KINDS', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../src/annotation.ts', import.meta.url)),
      'utf8',
    )
    const closedSet = source.match(/Kinds are a closed set \(([^)]*)\)/)?.[1]
    expect(closedSet).toBeDefined()
    const documented = [...(closedSet ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1])
    expect(documented.length).toBeGreaterThan(0)
    expect(documented).toEqual([...ANNOTATION_KINDS])
  })

  it('validates the ID namespace per kind', () => {
    expect(tool('TL001').kind).toBe('tool')
    expect(waypoint('WT014').kind).toBe('waypoint')
    expect(useCase('UC055').kind).toBe('useCase')
    expect(filter('FT001').kind).toBe('filter')
    expect(() => filter('TL001')).toThrow(/Invalid filter annotation id 'TL001'/)
    expect(() => tool('WT001')).toThrow(/Invalid tool annotation id 'WT001'/)
    expect(() => waypoint('TL001')).toThrow(/Invalid waypoint annotation id 'TL001'/)
    expect(() => useCase('UC55')).toThrow(/Invalid useCase annotation id 'UC55'/)
  })

  it('returns frozen metadata records', () => {
    const refs = ['UC055', 'UC057']
    const annotation = tool('TL200', {
      name: 'chapter-validator',
      description: 'Validates markdown structure',
      refs,
      meta: { file: 'chapter-validator.ts' },
    })
    refs.push('UC058')

    expect(Object.isFrozen(annotation)).toBe(true)
    expect(Object.isFrozen(annotation.refs)).toBe(true)
    expect(Object.isFrozen(annotation.meta)).toBe(true)
    expect(annotation.refs).toEqual(['UC055', 'UC057'])
    expect(Object.isFrozen(tool)).toBe(true)
  })

  it('attaches without changing enumerable shape', () => {
    const target = { name: 'target' }
    const same = annotate(target, tool('TL001'), useCase('UC058'))

    expect(same).toBe(target)
    expect(Object.keys(target)).toEqual(['name'])
    expect(isAnnotated(target)).toBe(true)
    expect(annotationsOf(target).map((a) => ('id' in a ? a.id : a.categories.join(',')))).toEqual([
      'TL001',
      'UC058',
    ])
    expect(annotationOf(target, 'tool')?.id).toBe('TL001')
    expect(annotationOf(target, 'waypoint')).toBeUndefined()
  })

  it('keeps one annotation per kind and is idempotent', () => {
    const target = {}
    annotate(target, tool('TL001'))
    annotate(target, tool('TL001'))

    expect(annotationsOf(target)).toHaveLength(1)
    expect(() => annotate(target, tool('TL002'))).toThrow(/already annotated with TL001/)
  })

  it('rejects foreign objects as annotations', () => {
    expect(() => annotate({}, { kind: 'tool', id: 'TL001' } as never)).toThrow(/must be frozen/)
    expect(() => annotate({}, { kind: 'other', id: 'X001' } as never)).toThrow(
      /Unknown annotation kind 'other'/,
    )
  })

  it('records annotations in the process registry', () => {
    const toolTarget = annotate({ name: 'my-tool' }, tool('TL001'))
    const waypointTarget = annotate({ name: 'jsonl' }, waypoint('WT001'))
    annotate({ name: 'second-tool' }, useCase('UC055'))

    expect(listAnnotations()).toHaveLength(3)
    expect(listAnnotations('tool')).toHaveLength(1)
    expect(findAnnotation('TL001')[0]?.target).toBe(toolTarget)
    expect(findAnnotation('WT001')[0]?.target).toBe(waypointTarget)
    expect(findAnnotation('UC055')).toHaveLength(1)
  })

  it('supports the decorator adapter without context.metadata', () => {
    class ResumeFlow {}
    class RunFlow {
      resume() {}
    }

    const decorated = decorate(useCase('UC006', { name: 'Resume a run' }))(ResumeFlow)
    decorate(useCase('UC005'))(RunFlow.prototype.resume)

    expect(decorated).toBe(ResumeFlow)
    expect(annotationOf(ResumeFlow, 'useCase')?.id).toBe('UC006')
    expect(annotationOf(RunFlow.prototype.resume, 'useCase')?.id).toBe('UC005')
  })

  it('keeps annotations optional for user-defined tools', () => {
    const created = defineTool<string, string>({
      name: 'plain-tool',
      version: '1.0.0',
      description: 'no annotations',
      async invoke(ex) {
        return ex
      },
    })

    expect(isAnnotated(created)).toBe(false)
    expect(annotationsOf(created)).toEqual([])
  })

  it('builds frozen category annotations from a string list', () => {
    const categories = ['validator', 'markdown']
    const annotation = category(categories, { description: 'Markdown checks' })
    categories.push('mutated')

    expect(annotation.kind).toBe('category')
    expect(annotation.categories).toEqual(['validator', 'markdown'])
    expect(Object.isFrozen(annotation)).toBe(true)
    expect(Object.isFrozen(annotation.categories)).toBe(true)
    expect(category(['validator', 'validator']).categories).toEqual(['validator'])
    expect(() => category([])).toThrow(/non-empty array/)
    expect(() => category(['Validator'])).toThrow(/lowercase kebab-case/)
  })

  it('supports tool and category annotations on the same value', () => {
    const target = annotate({ name: 'chapter-validator' }, tool('TL063'), category(['validator']))

    expect(annotationOf(target, 'tool')?.id).toBe('TL063')
    expect(annotationOf(target, 'category')?.categories).toEqual(['validator'])
    expect(listAnnotations('category')).toHaveLength(1)
  })

  it('attaches and filters FT### filter annotations', () => {
    const target = annotate({ name: 'odd' }, filter('FT001', { description: 'Keeps odd numbers' }))

    expect(annotationOf(target, 'filter')?.id).toBe('FT001')
    expect(listAnnotations('filter')).toHaveLength(1)
    expect(findAnnotation('FT001')[0]?.target).toBe(target)
  })

  it('defineTool attaches annotations from its config', () => {
    const created = defineTool<string, string>({
      name: 'annotated-tool',
      version: '1.0.0',
      description: 'test',
      annotations: [tool('TL900', { refs: ['UC001'] }), useCase('UC001')],
      async invoke(ex) {
        return ex
      },
    })

    expect(annotationsOf(created).map((a) => ('id' in a ? a.id : a.categories.join(',')))).toEqual([
      'TL900',
      'UC001',
    ])
    expect(created.name).toBe('annotated-tool')
  })
})
