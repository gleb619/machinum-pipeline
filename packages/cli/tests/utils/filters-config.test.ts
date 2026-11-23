import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  Runner,
  defineFilter,
  filters,
  registry,
  resetFilterRegistry,
  resolveFilter,
  tryResolveFilter,
} from '@mt/core'
import type { Envelope, GlobalContext, ParsedUri, Pipeline } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  parseFiltersConfig,
  registerConfiguredFilters,
  resetConfiguredFilterCache,
} from '../../src/utils/filters-config.js'

async function writeConfig(root: string, filtersBlock: unknown): Promise<void> {
  await writeFile(join(root, 'mt.json'), JSON.stringify({ filters: filtersBlock }), 'utf-8')
}

function registerNumberFilter(name = 'num-filter'): void {
  defineFilter(name)
    .params([
      { name: 'factor', in: 'query', type: 'number', default: 1.5 },
      { name: 'min', in: 'query', type: 'number' },
    ])
    .when(() => true)
    .describe('test numeric filter')
    .appliesTo('number')
    .register()
}

function registerPathFilter(name = 'over'): void {
  defineFilter(name)
    .params([{ name: 'n', in: 'path', type: 'number', required: true }])
    .when(() => true)
    .register()
}

/** Source/target for the "module filter in a real run" test — registered once per file. */
const moduleRunWritten: string[] = []
registry.registerSource('cfg-filter-src', (uri: ParsedUri) => ({
  uri: uri.raw,
  lifestyle: 'resumable' as const,
  async *start() {
    for (const [index, item] of ['ok', 'no', 'long enough', 'x'].entries()) {
      yield { id: `ex-${index}`, item, meta: {} }
    }
  },
  async *resume() {
    for (const [index, item] of ['ok', 'no', 'long enough', 'x'].entries()) {
      yield { id: `ex-${index}`, item, meta: {} }
    }
  },
}))
registry.registerTarget('cfg-filter-target', (uri: ParsedUri) => ({
  uri: uri.raw,
  async open() {
    moduleRunWritten.length = 0
  },
  async write(env: Envelope<unknown>) {
    moduleRunWritten.push(String(env.item))
  },
  async close() {},
}))

const moduleRunContext: GlobalContext = {
  project: { name: 'test', root: '/tmp/test-filters-config-run' },
  defaults: {
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run' as const,
    concurrency: 1,
  },
  settings: {},
  env: {},
}

function moduleFilterPipeline(): Pipeline {
  return {
    id: 'cfg-filter-run',
    retry: { max: 0, backoffMs: 0, strategy: 'fixed' as const },
    onError: 'fail-run',
    steps: [
      { type: 'source', config: { uri: 'cfg-filter-src://in' } },
      {
        type: 'filter',
        config: {
          name: 'long-enough',
          uri: 'filter://long-enough',
          ref: { kind: 'pending', uri: 'filter://long-enough' },
        },
      },
      { type: 'target', config: { uri: 'cfg-filter-target://out' } },
    ],
  }
}

describe('parseFiltersConfig', () => {
  it('accepts an absent block', () => {
    expect(parseFiltersConfig(undefined)).toEqual({})
  })

  it('rejects a non-object block', () => {
    expect(() => parseFiltersConfig([])).toThrow('Invalid mt.json: filters must be an object')
  })

  it('rejects a non-object entry', () => {
    expect(() => parseFiltersConfig({ ok: 'nope' })).toThrow(
      'Invalid mt.json: filters.ok must be an object',
    )
  })

  it('rejects an invalid config key', () => {
    expect(() => parseFiltersConfig({ 'Not-Valid': { kind: 'builtin', use: 'odd' } })).toThrow(
      "invalid filter name 'Not-Valid'",
    )
  })

  it('rejects an unknown kind', () => {
    expect(() => parseFiltersConfig({ x: { kind: 'alias' } })).toThrow(
      'filters.x.kind must be "builtin" or "module"',
    )
  })

  it('rejects a builtin without use', () => {
    expect(() => parseFiltersConfig({ x: { kind: 'builtin' } })).toThrow(
      'filters.x.use must be a non-empty filter name',
    )
  })

  it('rejects module-only and builtin-only keys', () => {
    expect(() =>
      parseFiltersConfig({ x: { kind: 'builtin', use: 'odd', from: './x.ts' } }),
    ).toThrow('filters.x.from is only valid for kind "module"')
    expect(() => parseFiltersConfig({ x: { kind: 'module', from: './x.ts', use: 'odd' } })).toThrow(
      'filters.x.use is only valid for kind "builtin"',
    )
  })

  it('rejects a module without from', () => {
    expect(() => parseFiltersConfig({ x: { kind: 'module' } })).toThrow(
      'filters.x.from must be a non-empty path',
    )
  })

  it('rejects extra module keys', () => {
    expect(() => parseFiltersConfig({ x: { kind: 'module', from: './x.ts', factor: 2 } })).toThrow(
      'filters.x.factor is not valid for kind "module"',
    )
  })

  it('collects non-reserved builtin keys as params', () => {
    const parsed = parseFiltersConfig({
      big: { kind: 'builtin', use: 'chapter-longer-than-avg', describe: 'big', factor: 2 },
    })
    expect(parsed.big).toEqual({
      kind: 'builtin',
      use: 'chapter-longer-than-avg',
      describe: 'big',
      params: { factor: 2 },
    })
  })
})

describe('registerConfiguredFilters', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-filters-config-'))
    resetFilterRegistry()
    resetConfiguredFilterCache()
  })

  afterEach(async () => {
    resetFilterRegistry()
    resetConfiguredFilterCache()
    await rm(root, { recursive: true, force: true })
  })

  it('binds a builtin to a registered filter, merging defaults with config params', async () => {
    registerNumberFilter()
    await writeConfig(root, {
      mine: { kind: 'builtin', use: 'num-filter' },
      wide: { kind: 'builtin', use: 'num-filter', factor: 2, min: 3, describe: 'wide' },
    })

    await expect(registerConfiguredFilters(root)).resolves.toEqual(['mine', 'wide'])

    expect(resolveFilter('filter://mine').params).toEqual({ factor: 1.5 })
    expect(resolveFilter('filter://wide').params).toEqual({ factor: 2, min: 3 })
    expect(filters.alias('wide')?.description).toBe('wide')
    expect('filter' in tryResolveFilter('filter://wide')).toBe(true)
  })

  it('maps builtin path/range params onto the target URI', async () => {
    registerPathFilter()
    defineFilter('within')
      .params([{ name: 'range', in: 'path', type: 'range', required: true }])
      .when(() => true)
      .register()
    await writeConfig(root, {
      over5: { kind: 'builtin', use: 'over', n: 5 },
      'in-range': { kind: 'builtin', use: 'within', range: { from: 1, to: 3 } },
    })

    await registerConfiguredFilters(root)

    const over = resolveFilter('filter://over5')
    expect(over.filter.name).toBe('over')
    expect(over.params).toEqual({ n: 5 })
    expect(over.pathParams).toEqual(['5'])

    const within = resolveFilter('filter://in-range')
    expect(within.params).toEqual({ range: { from: 1, to: 3 } })
    expect(within.pathParams).toEqual(['1..3'])
  })

  it('errors when the builtin target is unknown, naming the key and the filter', async () => {
    await writeConfig(root, { x: { kind: 'builtin', use: 'missing' } })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "Invalid mt.json: filters.x.use: unknown filter 'missing'",
    )
  })

  it('errors on an undeclared builtin param', async () => {
    registerNumberFilter()
    await writeConfig(root, { x: { kind: 'builtin', use: 'num-filter', bogus: 1 } })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "filters.x: filter 'num-filter' has no parameter 'bogus'",
    )
  })

  it('errors on a value the target filter cannot coerce', async () => {
    registerNumberFilter()
    await writeConfig(root, { x: { kind: 'builtin', use: 'num-filter', factor: 'abc' } })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "filters.x: parameter 'factor' must be a number, got 'abc'",
    )
  })

  it('errors on a name collision with a code-registered filter', async () => {
    defineFilter('taken')
      .when(() => true)
      .register()
    await writeConfig(root, { taken: { kind: 'builtin', use: 'taken' } })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "filters.taken: filter 'taken' is already registered; duplicate names are not allowed",
    )
  })

  it('is idempotent across repeated loads for the same project', async () => {
    registerNumberFilter()
    await writeConfig(root, { mine: { kind: 'builtin', use: 'num-filter' } })

    await registerConfiguredFilters(root)
    await expect(registerConfiguredFilters(root)).resolves.toEqual(['mine'])
    expect(filters.listAliases().filter((entry) => entry.alias === 'mine')).toHaveLength(1)
  })

  it('loads a module exporting a bare predicate', async () => {
    await writeFile(
      join(root, 'non-trivial.mjs'),
      'export default (ex) => typeof ex.item === "string" && ex.item.length > 3\n',
      'utf-8',
    )
    await writeConfig(root, { 'non-trivial': { kind: 'module', from: './non-trivial.mjs' } })

    await registerConfiguredFilters(root)

    const resolved = resolveFilter('filter://non-trivial')
    expect(resolved.filter.name).toBe('non-trivial')
    const filter = resolved.filter
    if (!('when' in filter)) throw new Error('expected a stateless filter')
    const keep = (item: string) =>
      filter.when({ id: 'x', item, meta: {}, variables: [] }, resolved.params, {} as never)
    expect(keep('long enough')).toBe(true)
    expect(keep('no')).toBe(false)
  })

  it('runs a module-kind filter end to end in a pipeline', async () => {
    await writeFile(
      join(root, 'long-enough.mjs'),
      'export default (ex) => typeof ex.item === "string" && ex.item.length > 3\n',
      'utf-8',
    )
    await writeConfig(root, { 'long-enough': { kind: 'module', from: './long-enough.mjs' } })
    await registerConfiguredFilters(root)

    // The pipeline carries a pending ref, exactly as a definition loaded before mt.json
    // would; the runner resolves it against the configured name at step initialization.
    await new Runner(moduleFilterPipeline(), moduleRunContext).start()

    expect(moduleRunWritten).toEqual(['long enough'])
  })

  it('loads a module exporting a definition object with params and metadata', async () => {
    await writeFile(
      join(root, 'stateful.mjs'),
      [
        'export const params = [{ name: "min", in: "query", type: "number", default: 2 }]',
        'export default {',
        '  prepare: async () => () => true,',
        '  description: "module description",',
        '  appliesTo: "number",',
        '}',
        '',
      ].join('\n'),
      'utf-8',
    )
    await writeConfig(root, {
      stateful: { kind: 'module', from: './stateful.mjs', describe: 'config description' },
    })

    await registerConfiguredFilters(root)

    const resolved = resolveFilter('filter://stateful?min=4')
    expect(resolved.params).toEqual({ min: 4 })
    expect(resolved.filter.description).toBe('config description')
    expect(resolved.filter.appliesTo).toBe('number')
    expect('prepare' in resolved.filter).toBe(true)
  })

  it('rejects module paths outside the project tree', async () => {
    await writeConfig(root, {
      escape: { kind: 'module', from: '../escape.mjs' },
      absolute: { kind: 'module', from: resolve(root, 'inside.mjs') },
    })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "filters.escape.from: must stay inside the project tree, got '../escape.mjs'",
    )
  })

  it('rejects an absolute module path', async () => {
    await writeConfig(root, {
      absolute: { kind: 'module', from: resolve(root, 'inside.mjs') },
    })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      'must be relative to the mt.json directory',
    )
  })

  it('rejects a module path with a non-JS/TS extension', async () => {
    await writeConfig(root, { x: { kind: 'module', from: './filters.txt' } })
    await expect(registerConfiguredFilters(root)).rejects.toThrow(
      "filters.x.from: must point to a .ts or .js module, got './filters.txt'",
    )
  })

  it('resolves config names at definition time (before a pipeline module loads)', async () => {
    registerNumberFilter()
    await writeConfig(root, { mine: { kind: 'builtin', use: 'num-filter' } })

    expect(tryResolveFilter('filter://mine')).toMatchObject({ kind: 'pending' })
    await registerConfiguredFilters(root)
    expect(tryResolveFilter('filter://mine').kind).toBe('filter')
  })
})

describe('config filters wiring (architectural)', () => {
  it('run/resume/explain register mt.json filters before importing the pipeline', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join: joinPath } = await import('node:path')

    for (const file of ['run.ts', 'resume.ts', 'explain.ts']) {
      const source = await readFile(
        joinPath(import.meta.dirname, '..', '..', 'src', 'commands', file),
        'utf-8',
      )
      const registerAt = source.indexOf('registerConfiguredFilters(')
      expect(registerAt, `${file} calls registerConfiguredFilters`).toBeGreaterThan(-1)
      for (const loader of ['loadRunnable(', 'loadPipeline(']) {
        const loadAt = source.indexOf(loader)
        if (loadAt !== -1) {
          expect(registerAt, `${file}: registration before ${loader}`).toBeLessThan(loadAt)
        }
      }
    }
  })
})
