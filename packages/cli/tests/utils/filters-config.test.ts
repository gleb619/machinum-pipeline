import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  Runner,
  defineFilter,
  filters,
  itemOf,
  readMtConfig,
  registry,
  resetFilterRegistry,
  resolveFilter,
  toExchange,
  tryResolveFilter,
} from '@mt/core'
import type { Envelope, Filter, GlobalContext, ParsedUri, Pipeline } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadConfiguredFilters, parseFiltersConfig } from '../../src/utils/filters-config.js'

async function writeConfig(root: string, filtersBlock: unknown): Promise<void> {
  await writeFile(join(root, 'mt.json'), JSON.stringify({ filters: filtersBlock }), 'utf-8')
}

async function loadFor(root: string): Promise<Readonly<Record<string, Filter>>> {
  const config = await readMtConfig(root)
  return loadConfiguredFilters(root, config.filters)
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
    moduleRunWritten.push(String(itemOf(env)))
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

describe('loadConfiguredFilters', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-filters-config-'))
    resetFilterRegistry()
  })

  afterEach(async () => {
    resetFilterRegistry()
    await rm(root, { recursive: true, force: true })
  })

  it('binds a builtin to a project-scoped filter, merging defaults with config params', async () => {
    registerNumberFilter()
    await writeConfig(root, {
      mine: { kind: 'builtin', use: 'num-filter' },
      wide: { kind: 'builtin', use: 'num-filter', factor: 2, min: 3, describe: 'wide' },
    })

    const loaded = await loadFor(root)
    expect(Object.keys(loaded)).toEqual(['mine', 'wide'])

    expect(resolveFilter('filter://mine', undefined, loaded).params).toEqual({ factor: 1.5 })
    expect(resolveFilter('filter://wide', undefined, loaded).params).toEqual({
      factor: 2,
      min: 3,
    })
    expect(loaded.wide?.description).toBe('wide')
    expect(tryResolveFilter('filter://wide', undefined, loaded).kind).toBe('filter')
  })

  it('maps builtin path/range params onto the project filter', async () => {
    registerPathFilter()
    defineFilter('within')
      .params([{ name: 'range', in: 'path', type: 'range', required: true }])
      .when(() => true)
      .register()
    await writeConfig(root, {
      over5: { kind: 'builtin', use: 'over', n: 5 },
      'in-range': { kind: 'builtin', use: 'within', range: { from: 1, to: 3 } },
    })

    const loaded = await loadFor(root)

    const over = resolveFilter('filter://over5', undefined, loaded)
    expect(over.filter.name).toBe('over5')
    expect(over.params).toEqual({ n: 5 })

    const within = resolveFilter('filter://in-range', undefined, loaded)
    expect(within.params).toEqual({ range: { from: 1, to: 3 } })
  })

  it('errors when the builtin target is unknown, naming the key and the filter', async () => {
    await writeConfig(root, { x: { kind: 'builtin', use: 'missing' } })
    await expect(loadFor(root)).rejects.toThrow(
      "Invalid mt.json: filters.x.use: unknown filter 'missing'",
    )
  })

  it('errors on an undeclared builtin param', async () => {
    registerNumberFilter()
    await writeConfig(root, { x: { kind: 'builtin', use: 'num-filter', bogus: 1 } })
    await expect(loadFor(root)).rejects.toThrow(
      "filters.x: filter 'num-filter' has no parameter 'bogus'",
    )
  })

  it('errors on a value the target filter cannot coerce', async () => {
    registerNumberFilter()
    await writeConfig(root, { x: { kind: 'builtin', use: 'num-filter', factor: 'abc' } })
    await expect(loadFor(root)).rejects.toThrow(
      "filters.x: parameter 'factor' must be a number, got 'abc'",
    )
  })

  it('errors on a name collision with a code-registered filter', async () => {
    defineFilter('taken')
      .when(() => true)
      .register()
    await writeConfig(root, { taken: { kind: 'builtin', use: 'taken' } })
    await expect(loadFor(root)).rejects.toThrow(
      "filters.taken: filter 'taken' is already registered; duplicate names are not allowed",
    )
  })

  it('keeps the same name isolated between projects', async () => {
    registerNumberFilter()
    const other = await mkdtemp(join(tmpdir(), 'mt-filters-config-other-'))
    try {
      await writeConfig(root, { mine: { kind: 'builtin', use: 'num-filter', factor: 2 } })
      await writeConfig(other, { mine: { kind: 'builtin', use: 'num-filter', factor: 3 } })

      const first = await loadFor(root)
      const second = await loadFor(other)

      expect(resolveFilter('filter://mine', undefined, first).params).toEqual({ factor: 2 })
      expect(resolveFilter('filter://mine', undefined, second).params).toEqual({ factor: 3 })
      expect(filters.has('mine')).toBe(false)
      expect(() => resolveFilter('filter://mine')).toThrow(/unknown filter 'mine'/)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })

  it('is idempotent across repeated loads and never touches the process registry', async () => {
    registerNumberFilter()
    await writeConfig(root, { mine: { kind: 'builtin', use: 'num-filter' } })

    const first = await loadFor(root)
    const second = await loadFor(root)
    expect(Object.keys(second)).toEqual(['mine'])
    expect(resolveFilter('filter://mine', undefined, second).params).toEqual({ factor: 1.5 })
    expect(first).not.toBe(second)
    expect(filters.has('mine')).toBe(false)
  })

  it('loads a module exporting a bare predicate', async () => {
    await writeFile(
      join(root, 'non-trivial.mjs'),
      "export default (ex) => { const v = (ex.variables ?? []).filter((x) => x.name === 'item' && x.qualifier === 'new').at(-1)?.value; return typeof v === \"string\" && v.length > 3 }\n",
      'utf-8',
    )
    await writeConfig(root, { 'non-trivial': { kind: 'module', from: './non-trivial.mjs' } })

    const loaded = await loadFor(root)

    const resolved = resolveFilter('filter://non-trivial', undefined, loaded)
    expect(resolved.filter.name).toBe('non-trivial')
    const filter = resolved.filter
    if (!('when' in filter)) throw new Error('expected a stateless filter')
    const keep = (item: string) =>
      filter.when(toExchange({ id: 'x', item, meta: {} }), resolved.params, {} as never)
    expect(keep('long enough')).toBe(true)
    expect(keep('no')).toBe(false)
  })

  it('runs a module-kind filter end to end in a pipeline', async () => {
    await writeFile(
      join(root, 'long-enough.mjs'),
      "export default (ex) => { const v = (ex.variables ?? []).filter((x) => x.name === 'item' && x.qualifier === 'new').at(-1)?.value; return typeof v === \"string\" && v.length > 3 }\n",
      'utf-8',
    )
    await writeConfig(root, { 'long-enough': { kind: 'module', from: './long-enough.mjs' } })
    const loaded = await loadFor(root)

    // The pipeline carries a pending ref, exactly as a definition loaded before mt.json
    // would; the runner resolves it against the project-scoped context at step init.
    await new Runner(moduleFilterPipeline(), { ...moduleRunContext, filters: loaded }).start()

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

    const loaded = await loadFor(root)

    const resolved = resolveFilter('filter://stateful?min=4', undefined, loaded)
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
    await expect(loadFor(root)).rejects.toThrow(
      "filters.escape.from: must stay inside the project tree, got '../escape.mjs'",
    )
  })

  it('rejects an absolute module path', async () => {
    await writeConfig(root, {
      absolute: { kind: 'module', from: resolve(root, 'inside.mjs') },
    })
    await expect(loadFor(root)).rejects.toThrow('must be relative to the mt.json directory')
  })

  it('rejects a module path with a non-JS/TS extension', async () => {
    await writeConfig(root, { x: { kind: 'module', from: './filters.txt' } })
    await expect(loadFor(root)).rejects.toThrow(
      "filters.x.from: must point to a .ts or .js module, got './filters.txt'",
    )
  })

  it('resolves config names through the project scope after a pending definition ref', async () => {
    registerNumberFilter()
    await writeConfig(root, { mine: { kind: 'builtin', use: 'num-filter' } })

    expect(tryResolveFilter('filter://mine')).toMatchObject({ kind: 'pending' })
    const loaded = await loadFor(root)
    expect(tryResolveFilter('filter://mine', undefined, loaded).kind).toBe('filter')
  })
})

describe('config filters wiring (architectural)', () => {
  it('CLI commands load builtins and rely on loadGlobalContext for project filters', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join: joinPath } = await import('node:path')

    for (const file of ['run.ts', 'resume.ts', 'explain.ts']) {
      const source = await readFile(
        joinPath(import.meta.dirname, '..', '..', 'src', 'commands', file),
        'utf-8',
      )
      expect(source, `${file} imports the builtin side effect`).toContain(
        "import '../utils/filters-config.js'",
      )
      expect(source, `${file} must not register config filters process-wide`).not.toContain(
        'registerConfiguredFilters(',
      )
    }

    const configSource = await readFile(
      joinPath(import.meta.dirname, '..', '..', '..', 'core', 'src', 'config.ts'),
      'utf-8',
    )
    expect(configSource).toContain('loadConfiguredFilters(projectRoot, config.filters)')
  })

  it('pipeline-loading entry points never bind config filters process-wide', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join: joinPath } = await import('node:path')
    const packages = joinPath(import.meta.dirname, '..', '..', '..')

    // `loadGlobalContext()` is the only project scope since T333, so an entry point that imports a
    // pipeline module must not reach for the deprecated shim: it resolves declarations but
    // registers nothing, leaving the caller with a filter map it throws away.
    for (const file of [
      joinPath('cli', 'src', 'utils', 'remote-run', 'index.ts'),
      joinPath('cli', 'src', 'commands', 'install.ts'),
      joinPath('mcp', 'src', 'handlers', 'pipelines.ts'),
      joinPath('mcp', 'src', 'handlers', 'invoke.ts'),
      joinPath('webui', 'server', 'routes', 'api', 'runs', 'start.ts'),
      joinPath('webui', 'server', 'routes', 'api', 'install.ts'),
      joinPath('webui', 'server', 'utils', 'find-tool.ts'),
      joinPath('webui', 'server', 'utils', 'pipeline-graph-cache.ts'),
    ]) {
      const source = await readFile(joinPath(packages, file), 'utf-8')
      expect(source, `${file} must not use the deprecated shim`).not.toContain(
        'registerConfiguredFilters(',
      )
    }
  })

  it('the CLI entry imports the builtin filters for lazy serve/mcp modules', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join: joinPath } = await import('node:path')
    const source = await readFile(
      joinPath(import.meta.dirname, '..', '..', 'src', 'index.ts'),
      'utf-8',
    )
    expect(source).toContain("import '@mt/filters'")
  })
})
