import { beforeEach, describe, expect, it } from 'vitest'
import { annotationOf, annotationsOf, tool } from '../src/annotation.js'
import { defineTool } from '../src/dsl.js'
import { createExchange, itemOf, withItem } from '../src/exchange.js'
import {
  ToolAliasRegistry,
  defineToolAlias,
  listToolAliases,
  resolveToolAlias,
  toolAliases,
} from '../src/tool-aliases.js'
import type { Tool, ToolContext } from '../src/types.js'

const ctx = {} as ToolContext

function makeTool(name: string, output = `${name}-out`): Tool<unknown, unknown> {
  return defineTool<unknown, unknown>({
    name,
    version: '1.2.3',
    description: `${name} description`,
    cacheable: true,
    idempotent: false,
    invoke: async (ex) => withItem(ex, output),
  })
}

describe('tool aliases', () => {
  beforeEach(() => {
    toolAliases.reset()
  })

  it('registers and resolves an alias; facade delegates to the target', async () => {
    const target = makeTool('alias-target-basic')
    const facade = defineToolAlias('test-alias-basic').to(target).register()

    expect(toolAliases.has('test-alias-basic')).toBe(true)
    expect(toolAliases.resolve('test-alias-basic')).toBe(target)
    expect(resolveToolAlias('test-alias-basic')).toBe(target)
    expect(facade.name).toBe('test-alias-basic')
    expect(facade.invoke).toBe(target.invoke)
    expect(facade.version).toBe(target.version)
    expect(facade.cacheable).toBe(target.cacheable)
    expect(facade.idempotent).toBe(target.idempotent)
    expect(facade.args).toBe(target.args)

    const out = await facade.invoke(createExchange('input'), ctx)
    expect(itemOf(out)).toBe('alias-target-basic-out')
  })

  it('uses the default description and honours .describe()', () => {
    const target = makeTool('alias-target-description')
    const defaulted = defineToolAlias('test-alias-default-description').to(target).register()
    const described = defineToolAlias('test-alias-described')
      .to(target)
      .describe('Custom alias description')
      .register()

    expect(defaulted.description).toBe("Alias for 'alias-target-description'")
    expect(described.description).toBe('Custom alias description')
  })

  it('is idempotent for the same target and rejects a conflicting target', () => {
    const target = makeTool('alias-target-idempotent')
    const other = makeTool('alias-target-conflict')
    const first = defineToolAlias('test-alias-idempotent').to(target).register()
    const second = defineToolAlias('test-alias-idempotent')
      .to(target)
      .describe('ignored on no-op')
      .register()

    expect(second.name).toBe(first.name)
    expect(toolAliases.resolve('test-alias-idempotent')).toBe(target)
    expect(toolAliases.entry('test-alias-idempotent')?.description).toBeUndefined()
    expect(() => defineToolAlias('test-alias-idempotent').to(other).register()).toThrow(
      "Tool alias 'test-alias-idempotent' already registered for tool 'alias-target-idempotent'; refusing to alias 'alias-target-conflict'",
    )
  })

  it('treats a same-name/version instance from another module graph as the same target', () => {
    const target = makeTool('alias-target-graph')
    const copy = makeTool('alias-target-graph')
    expect(copy).not.toBe(target)
    defineToolAlias('test-alias-graph').to(target).register()
    expect(() => defineToolAlias('test-alias-graph').to(copy).register()).not.toThrow()
    expect(toolAliases.resolve('test-alias-graph')).toBe(target)
  })

  it('resolves a chained alias target and rejects an unknown string target', () => {
    const target = makeTool('alias-target-chain')
    const base = defineToolAlias('test-alias-chain-base').to(target).register()
    const chained = defineToolAlias('test-alias-chain')
      .to('test-alias-chain-base')
      .describe('Alias of an alias')
      .register()

    expect(toolAliases.resolve('test-alias-chain')).toBe(target)
    expect(base.name).toBe('test-alias-chain-base')
    expect(chained.name).toBe('test-alias-chain')
    expect(() => defineToolAlias('test-alias-chain-missing').to('no-such-alias')).toThrow(
      "Unknown tool alias 'no-such-alias' — pass the Tool instance or register that alias first",
    )
  })

  it('rejects an invalid alias name and a registration without a target', () => {
    expect(() => defineToolAlias('bad alias')).toThrow(
      "Invalid tool alias 'bad alias' — expected letters, digits, '.', '_' or '-', starting with a letter or digit",
    )
    expect(() => defineToolAlias('.leading-dot')).toThrow(/Invalid tool alias/)
    expect(() => defineToolAlias('test-alias-no-target').register()).toThrow(
      "Tool alias 'test-alias-no-target' has no target — call .to(tool) before .register()",
    )
  })

  it('copies the target annotations onto the facade', () => {
    const target = defineTool<unknown, unknown>({
      name: 'alias-target-annotated',
      version: '1.0.0',
      description: 'Annotated target',
      annotations: [tool('TL999', { name: 'x' })],
      invoke: async (ex) => ex,
    })
    const facade = defineToolAlias('test-alias-annotated').to(target).register()

    expect(annotationsOf(facade)).toEqual(annotationsOf(target))
    expect(annotationOf(facade, 'tool')?.id).toBe('TL999')
  })

  it('annotates defineToolAlias with use case UC085', () => {
    expect(annotationOf(defineToolAlias, 'useCase')?.id).toBe('UC085')
  })

  it('lists aliases in registration order and resets the registry', () => {
    const target = makeTool('alias-target-list')
    defineToolAlias('test-alias-list-a').to(target).register()
    defineToolAlias('test-alias-list-b').to(target).register()

    expect(listToolAliases().map((entry) => entry.alias)).toEqual([
      'test-alias-list-a',
      'test-alias-list-b',
    ])

    const local = new ToolAliasRegistry()
    local.register('test-alias-local', target)
    expect(local.list()).toHaveLength(1)
    local.reset()
    expect(local.list()).toEqual([])
  })

  it('reports known aliases when resolveToolAlias cannot find one', () => {
    const target = makeTool('alias-target-known')
    defineToolAlias('test-alias-known-b').to(target).register()
    defineToolAlias('test-alias-known-a').to(target).register()

    expect(() => resolveToolAlias('test-alias-missing')).toThrow(
      "Unknown tool alias 'test-alias-missing' — known aliases: test-alias-known-a, test-alias-known-b",
    )
  })
})
