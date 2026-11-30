import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

/**
 * `GET /api/filters` (T378) against the `filters-project` fixture: code-registered filters, a
 * transparent alias, both `mt.json` binding kinds, the pipelines that use them, and the two
 * failure modes that must answer as warnings instead of a 500.
 */
const PROJECT = join(import.meta.dirname, '..', 'fixtures', 'filters-project')

interface RegistryParam {
  name: string
  in: string
  type: string
  required: boolean
  default: string | null
  min: number | null
  max: number | null
}

interface RegistryRow {
  name: string
  uri: string
  usage: string
  kind: string
  binding: string | null
  target: string | null
  description: string | null
  appliesTo: string | null
  stateful: boolean
  params: RegistryParam[]
  examples: string[]
  usedBy: string[]
}

interface RegistryBody {
  schemaVersion: number
  filters: RegistryRow[]
  warnings: string[]
}

describe('GET /api/filters', () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: PROJECT })
  })

  afterAll(async () => {
    await handle.close()
  })

  async function registry(): Promise<RegistryBody> {
    const response = await fetch(`${handle.url}/api/filters`)
    expect(response.status).toBe(200)
    return (await response.json()) as RegistryBody
  }

  function row(body: RegistryBody, name: string): RegistryRow {
    const found = body.filters.find((filter) => filter.name === name)
    if (!found) throw new Error(`missing filter '${name}' in ${JSON.stringify(body.filters)}`)
    return found
  }

  it('lists every registry name, alias and project declaration, sorted', async () => {
    const body = await registry()
    expect(body.schemaVersion).toBe(1)
    expect(body.filters.map((filter) => filter.name)).toEqual([
      'long-enough',
      'loud',
      'no-noise',
      'short',
      'title-only',
    ])
  })

  it('describes a code filter with its params, usage and the pipelines that use it', async () => {
    const body = await registry()
    const long = row(body, 'long-enough')
    expect(long.kind).toBe('code')
    expect(long.uri).toBe('filter://long-enough')
    expect(long.usage).toBe('filter://long-enough/<n>')
    expect(long.description).toBe('Keeps strings at least <n> characters long')
    expect(long.appliesTo).toBe('string')
    expect(long.stateful).toBe(false)
    expect(long.binding).toBeNull()
    expect(long.target).toBeNull()
    expect(long.params).toEqual([
      { name: 'n', in: 'path', type: 'number', required: true, default: null, min: 0, max: null },
    ])
    // Authored URIs first, in module order, then the generated concrete example.
    expect(long.examples).toEqual([
      'filter://long-enough/20',
      'filter://long-enough/500',
      'filter://long-enough/1',
    ])
    expect(long.usedBy).toEqual(['pipelines/books.ts', 'pipelines/quiet.ts'])
  })

  it('marks a prepare filter as stateful and keeps its defaulted query option', async () => {
    const body = await registry()
    const loud = row(body, 'loud')
    expect(loud.stateful).toBe(true)
    expect(loud.params).toEqual([
      {
        name: 'min',
        in: 'query',
        type: 'number',
        required: false,
        default: '8',
        min: 1,
        max: null,
      },
    ])
    expect(loud.usage).toBe('filter://loud?min=<number>')
    // `filter://no-noise` is authored in books.ts and expands here, so the alias URI is a usage.
    expect(loud.examples).toEqual([
      'filter://no-noise',
      'filter://loud?min=4',
      'filter://loud?min=8',
    ])
    expect(loud.usedBy).toEqual(['pipelines/books.ts', 'pipelines/quiet.ts'])
  })

  it('lists an alias with the URI it expands to', async () => {
    const body = await registry()
    const alias = row(body, 'no-noise')
    expect(alias.kind).toBe('alias')
    expect(alias.target).toBe('filter://loud?min=12')
    expect(alias.description).toBe('Readable name for the anti-spam pass')
    expect(alias.params).toEqual([])
    expect(alias.usage).toBe('filter://no-noise')
    expect(alias.examples).toEqual(['filter://no-noise'])
    expect(alias.usedBy).toEqual(['pipelines/books.ts'])
  })

  it('resolves an mt.json builtin binding into a project row with config defaults', async () => {
    const body = await registry()
    const short = row(body, 'short')
    expect(short.kind).toBe('project')
    expect(short.binding).toBe('builtin')
    expect(short.target).toBe('filter://long-enough')
    // No `describe` in the config: the bound filter's description carries over.
    expect(short.description).toBe('Keeps strings at least <n> characters long')
    expect(short.params).toEqual([
      { name: 'n', in: 'path', type: 'number', required: true, default: '200', min: 0, max: null },
    ])
    expect(short.examples).toEqual(['filter://short'])
    expect(short.usedBy).toEqual(['pipelines/books.ts'])
  })

  it('loads a module filter and lets mt.json describe win', async () => {
    const body = await registry()
    const titleOnly = row(body, 'title-only')
    expect(titleOnly.kind).toBe('project')
    expect(titleOnly.binding).toBe('module')
    expect(titleOnly.target).toBeNull()
    expect(titleOnly.description).toBe('Keeps items whose meta.title is set')
    expect(titleOnly.appliesTo).toBe('exchange')
    expect(titleOnly.usage).toBe('filter://title-only?lang=<string>')
    expect(titleOnly.params).toEqual([
      {
        name: 'lang',
        in: 'query',
        type: 'string',
        required: false,
        default: 'en',
        min: null,
        max: null,
      },
    ])
    expect(titleOnly.examples).toEqual(['filter://title-only'])
    expect(titleOnly.usedBy).toEqual([])
  })

  it('reports an unresolvable declaration, an unusable name and a broken module as warnings', async () => {
    const body = await registry()
    expect(body.filters.map((filter) => filter.name)).not.toContain('ghost')
    expect(body.warnings).toContain(
      'pipelines/broken.ts: fixture module deliberately fails to load',
    )
    expect(body.warnings.some((line) => line.startsWith('filters.missing:'))).toBe(true)
    expect(body.warnings).toContain(
      'filter://ghost: no registered filter or mt.json declaration for this name',
    )
  })

  it('gives every row at least one copyable example', async () => {
    const body = await registry()
    for (const filter of body.filters) {
      expect(filter.examples.length).toBeGreaterThan(0)
      expect(filter.examples[0]?.startsWith('filter://')).toBe(true)
    }
  })

  it('answers a project without a filters block from the registry alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mt-filters-empty-'))
    try {
      await writeFile(join(root, 'mt.json'), JSON.stringify({ pipelines: [] }))
      const other = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: root })
      try {
        const response = await fetch(`${other.url}/api/filters`)
        expect(response.status).toBe(200)
        const body = (await response.json()) as RegistryBody
        // The shared process registry is still visible; the other project's declarations,
        // examples and usages are not.
        expect(body.warnings).toEqual([])
        expect(body.filters.every((filter) => filter.kind !== 'project')).toBe(true)
        expect(body.filters.every((filter) => filter.usedBy.length === 0)).toBe(true)
      } finally {
        await other.close()
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
