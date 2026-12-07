import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import { buildToolRegistry } from '../../server/utils/tool-catalogue.js'

/**
 * `GET /api/tools` (T376) against the `tools-project` fixture: annotated and plain tools, one
 * tool reused by two modules, and a module that fails to import.
 */
const PROJECT = join(import.meta.dirname, '..', 'fixtures', 'tools-project')
const NESTED_PROJECT = join(import.meta.dirname, '..', 'fixtures', 'tools-nested-project')
const SAMPLE2_PROJECT = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'samples',
  'sample2-practical',
)

interface RegistryArg {
  name: string
  target: string
  direction: string
  type: string | null
  required: boolean
  default: string | null
  description: string
}

interface RegistryRow {
  name: string
  source: string
  version: string
  categories: string[]
  description: string | null
  cacheable: boolean
  idempotent: boolean
  args: RegistryArg[]
  usedBy: string[]
}

interface RegistryBody {
  schemaVersion: number
  tools: RegistryRow[]
  warnings: string[]
}

describe('GET /api/tools', () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: PROJECT })
  })

  afterAll(async () => {
    await handle.close()
  })

  async function registry(): Promise<Response> {
    return fetch(`${handle.url}/api/tools`)
  }

  function row(body: RegistryBody, name: string): RegistryRow {
    const found = body.tools.find((tool) => tool.name === name)
    if (!found) throw new Error(`missing tool '${name}' in ${JSON.stringify(body.tools)}`)
    return found
  }

  it('lists every pipeline tool with its catalogue metadata', async () => {
    const response = await registry()
    expect(response.status).toBe(200)
    const body = (await response.json()) as RegistryBody

    expect(body.schemaVersion).toBe(1)
    expect(body.tools.map((tool) => tool.name)).toEqual(['chapter-validator', 'slugify', 'upper'])

    const validator = row(body, 'chapter-validator')
    expect(validator.source).toBe('pipelines/books.ts')
    expect(validator.version).toBe('2.1.0')
    expect(validator.categories).toEqual(['validator', 'markdown'])
    // The `tool(TL###)` annotation wins over `Tool.description`.
    expect(validator.description).toBe('Validates a chapter against the ladder.')
    expect(validator.cacheable).toBe(true)
    expect(validator.idempotent).toBe(true)
    expect(validator.usedBy).toEqual(['pipelines/books.ts'])
    expect(validator.args).toEqual([
      {
        name: 'minScore',
        target: 'variable',
        direction: 'in',
        type: 'number',
        required: true,
        default: '0.7',
        description: 'Pass mark for a chapter',
      },
      {
        name: 'validationReport',
        target: 'variable',
        direction: 'out',
        type: null,
        required: false,
        default: null,
        description: 'Report the tool writes back',
      },
    ])

    const slugify = row(body, 'slugify')
    expect(slugify.description).toBe('Turns the item into a slug')
    expect(slugify.categories).toEqual(['text'])
    expect(slugify.args).toEqual([])
    expect(slugify.cacheable).toBe(false)
  })

  it('merges a tool used by two modules into one row with both pipelines', async () => {
    const body = (await (await registry()).json()) as RegistryBody
    const upper = row(body, 'upper')
    expect(upper.source).toBe('pipelines/books.ts')
    expect(upper.usedBy).toEqual(['pipelines/books.ts', 'pipelines/notes.ts'])
  })

  it('skips a module that fails to load and reports it as a warning', async () => {
    const body = (await (await registry()).json()) as RegistryBody
    expect(body.tools.map((tool) => tool.name)).not.toContain('inline')
    expect(body.warnings).toHaveLength(1)
    expect(body.warnings[0]).toContain('pipelines/broken.ts')
    expect(body.warnings[0]).toContain('deliberately fails to load')
  })

  it('answers an empty catalogue for a project without declared pipelines', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mt-tools-empty-'))
    try {
      await writeFile(join(root, 'mt.json'), JSON.stringify({ pipelines: [] }))
      const handle2 = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: root })
      try {
        const response = await fetch(`${handle2.url}/api/tools`)
        expect(response.status).toBe(200)
        const body = (await response.json()) as RegistryBody
        expect(body).toEqual({ schemaVersion: 1, tools: [], warnings: [] })
      } finally {
        await handle2.close()
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('GET /api/tools nested pipelines and process exports', () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1', projectRoot: NESTED_PROJECT })
  })

  afterAll(async () => {
    await handle.close()
  })

  it('walks subflow, split, batch, fork and process exports, and survives a cycle', async () => {
    const response = await fetch(`${handle.url}/api/tools`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as RegistryBody

    expect(body.warnings).toEqual([])
    expect(body.tools.map((tool) => tool.name)).toEqual([
      'batch-child-tool',
      'cycle-tool',
      'fork-left-tool',
      'fork-right-tool',
      'process-only-tool',
      'shared-tool',
      'split-child-tool',
      'subflow-child-tool',
    ])
  })

  it('keeps one row and one usedBy entry for a tool used top-level and nested', async () => {
    const body = (await (await fetch(`${handle.url}/api/tools`)).json()) as RegistryBody
    const shared = body.tools.find((tool) => tool.name === 'shared-tool')
    expect(shared?.usedBy).toEqual(['pipelines/nested.ts'])
  })

  it('finds the sample2 tools nested in batch children and process exports', async () => {
    const body = await buildToolRegistry(SAMPLE2_PROJECT)
    const names = body.tools.map((tool) => tool.name)
    expect(body.warnings).toEqual([])
    expect(names).toEqual(
      expect.arrayContaining([
        'word-counter',
        'sort-chapters',
        'summary-writer',
        'glossary-extractor',
      ]),
    )
  })
})
