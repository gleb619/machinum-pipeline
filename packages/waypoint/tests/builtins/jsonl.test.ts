import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { Readable } from 'node:stream'
import type { Envelope, ExchangeInput, ParsedUri, SourceContext, Variable } from '@mt/core'
import { createExchange, itemOf, toExchange } from '@mt/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createJsonlSource, createJsonlTarget } from '../../src/jsonl.js'

// Default to the real implementations; individual tests override with
// mockReturnValue when they need to fake the filesystem.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    createReadStream: vi.fn(actual.createReadStream),
    createWriteStream: vi.fn(actual.createWriteStream),
  }
})

vi.mock('node:readline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:readline')>()
  return {
    ...actual,
    createInterface: vi.fn(actual.createInterface),
  }
})

/** Minimal stand-in for the WriteStream AtomicStreamWriter drives. */
interface MockWriteStream {
  write: (chunk: string, cb?: (error?: Error | null) => void) => boolean
  end: () => void
  destroy: () => void
  on: () => void
  once: (event: string, cb: () => void) => MockWriteStream
}

describe('jsonl', () => {
  // Restore the real implementations between tests — earlier tests install
  // mockReturnValue overrides that would otherwise leak into real-file tests.
  beforeEach(async () => {
    const actualFs = await vi.importActual<typeof import('node:fs')>('node:fs')
    const actualRl = await vi.importActual<typeof import('node:readline')>('node:readline')
    vi.mocked(fs.createReadStream).mockReset().mockImplementation(actualFs.createReadStream)
    vi.mocked(fs.createWriteStream).mockReset().mockImplementation(actualFs.createWriteStream)
    vi.mocked(readline.createInterface).mockReset().mockImplementation(actualRl.createInterface)
  })

  it('should emit items from source', async () => {
    const mockReadStream = new Readable()
    vi.mocked(fs.createReadStream).mockReturnValue(
      mockReadStream as unknown as ReturnType<typeof fs.createReadStream>,
    )

    // Simulate read line
    const rlMock = {
      [Symbol.asyncIterator]: async function* () {
        yield JSON.stringify({ item: 'test' })
      },
    }
    vi.mocked(readline.createInterface).mockReturnValue(
      rlMock as unknown as ReturnType<typeof readline.createInterface>,
    )

    const uri: ParsedUri = {
      raw: 'jsonl://test.jsonl',
      scheme: 'jsonl',
      host: 'test.jsonl',
      path: 'test.jsonl',
      query: {},
      fragment: '',
    }
    const source = createJsonlSource(uri)

    const ctx = {
      run: {
        global: { project: { name: 'test', root: '/project' }, settings: {} },
      },
    } as unknown as SourceContext
    const results: Envelope<unknown>[] = []
    for await (const env of source.start(ctx)) {
      results.push(toExchange(env))
    }

    expect(results).toHaveLength(1)
    expect(results[0] && itemOf(results[0])).toBe('test')
  })

  it('stamps stable ids and keeps explicit id/variables from the line', async () => {
    vi.mocked(fs.createReadStream).mockReturnValue(
      new Readable() as unknown as ReturnType<typeof fs.createReadStream>,
    )
    const variables = [
      { id: 'v1', name: 'k', qualifier: 'new', value: 1, timestamp: 't', ephemeral: false },
    ] satisfies Variable[]
    const rlMock = {
      [Symbol.asyncIterator]: async function* () {
        yield JSON.stringify({ item: 'a' })
        yield JSON.stringify(createExchange('b', { id: 'custom', variables }))
      },
    }
    vi.mocked(readline.createInterface).mockReturnValue(
      rlMock as unknown as ReturnType<typeof readline.createInterface>,
    )
    const uri: ParsedUri = {
      raw: 'jsonl://t.jsonl',
      scheme: 'jsonl',
      host: 't.jsonl',
      path: 't.jsonl',
      query: {},
      fragment: '',
    }
    const ctx = {
      run: {
        global: { project: { name: 'test', root: '/project' }, settings: {} },
      },
    } as unknown as SourceContext
    const out = []
    for await (const env of createJsonlSource(uri).start(ctx)) out.push(toExchange(env))
    expect(out[0]?.id).toBe('/project/t.jsonl#0')
    expect(out[0]?.variables?.map((v) => v.name)).toEqual(['item'])
    expect(out[1]?.id).toBe('custom')
    expect(out[1]?.variables?.filter((v) => v.name !== 'item')).toEqual(variables)
  })

  it('applies defaultFolder setting to bare filename', async () => {
    const mockReadStream = new Readable()
    vi.mocked(fs.createReadStream).mockReturnValue(
      mockReadStream as unknown as ReturnType<typeof fs.createReadStream>,
    )

    const rlMock = {
      [Symbol.asyncIterator]: async function* () {
        yield JSON.stringify({ item: 'test' })
      },
    }
    vi.mocked(readline.createInterface).mockReturnValue(
      rlMock as unknown as ReturnType<typeof readline.createInterface>,
    )

    const uri: ParsedUri = {
      raw: 'jsonl://test.jsonl',
      scheme: 'jsonl',
      host: 'test.jsonl',
      path: 'test.jsonl',
      query: {},
      fragment: '',
    }
    const source = createJsonlSource(uri)

    const ctx = {
      run: {
        global: {
          project: { name: 'test', root: '/project' },
          settings: { 'waypoint.jsonl.defaultFolder': './custom/jsonl' },
        },
      },
    } as unknown as SourceContext

    for await (const _ of source.start(ctx)) {
      // drain
    }

    expect(fs.createReadStream).toHaveBeenCalledWith(
      expect.stringContaining('custom/jsonl/test.jsonl'),
      expect.anything(),
    )
  })

  it('does not apply defaultFolder when path already has directory', async () => {
    const mockReadStream = new Readable()
    vi.mocked(fs.createReadStream).mockReturnValue(
      mockReadStream as unknown as ReturnType<typeof fs.createReadStream>,
    )

    const rlMock = {
      [Symbol.asyncIterator]: async function* () {
        yield JSON.stringify({ item: 'test' })
      },
    }
    vi.mocked(readline.createInterface).mockReturnValue(
      rlMock as unknown as ReturnType<typeof readline.createInterface>,
    )

    const uri: ParsedUri = {
      raw: 'jsonl://./data/test.jsonl',
      scheme: 'jsonl',
      host: './data/test.jsonl',
      path: './data/test.jsonl',
      query: {},
      fragment: '',
    }
    const source = createJsonlSource(uri)

    const ctx = {
      run: {
        global: {
          project: { name: 'test', root: '/project' },
          settings: { 'waypoint.jsonl.defaultFolder': './custom/jsonl' },
        },
      },
    } as unknown as SourceContext

    for await (const _ of source.start(ctx)) {
      // drain
    }

    expect(fs.createReadStream).toHaveBeenCalledWith(
      expect.stringContaining('data/test.jsonl'),
      expect.anything(),
    )
  })

  it('applies defaultFolder to jsonl target', async () => {
    const mockWriteStream: MockWriteStream = {
      // AtomicStreamWriter awaits the write callback: flush synchronously.
      write: vi.fn((_chunk: string, cb?: (error?: Error | null) => void) => {
        cb?.()
        return true
      }),
      end: vi.fn(),
      destroy: vi.fn(),
      on: vi.fn(),
      // Opens synchronously so AtomicStreamWriter.open() can resolve.
      once: (event, cb) => {
        if (event === 'open') cb()
        return mockWriteStream
      },
    }
    vi.mocked(fs.createWriteStream).mockReturnValue(
      mockWriteStream as unknown as ReturnType<typeof fs.createWriteStream>,
    )

    const uri: ParsedUri = {
      raw: 'jsonl://out.jsonl',
      scheme: 'jsonl',
      host: 'out.jsonl',
      path: 'out.jsonl',
      query: {},
      fragment: '',
    }
    const target = createJsonlTarget(uri)

    const ctx = {
      run: {
        runId: 'run-1',
        global: {
          project: { name: 'test', root: '/project' },
          settings: { 'waypoint.jsonl.defaultFolder': './custom/jsonl' },
        },
      },
    } as unknown as SourceContext

    await target.open(ctx)

    // Writes go to a sibling temp file, renamed onto the target on close().
    expect(fs.createWriteStream).toHaveBeenCalledWith(
      expect.stringContaining('custom/jsonl/out.jsonl.tmp.'),
      expect.anything(),
    )
  })

  describe('envelope validation', () => {
    const ctx = {
      run: { global: { project: { name: 'test', root: '/project' }, settings: {} } },
    } as unknown as SourceContext

    function makeSource(file: string, query: Record<string, string> = {}) {
      const uri: ParsedUri = {
        raw: `jsonl://${file}`,
        scheme: 'jsonl',
        host: file,
        path: file,
        query,
        fragment: '',
      }
      return createJsonlSource<string>(uri)
    }

    it('rejects malformed JSON with file:line in the error', async () => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-')), 'bad.jsonl')
      fs.writeFileSync(file, '{"item":"a"}\n\nnot json\n')

      const source = makeSource(file)
      await expect(async () => {
        for await (const _ of source.start(ctx)) {
          // drain
        }
      }).rejects.toThrow(`${file}:3`)
    })

    it('rejects a line without an "item" property', async () => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-')), 'noitem.jsonl')
      fs.writeFileSync(file, '{"item":"a"}\n{"title":"x"}\n')

      const source = makeSource(file)
      await expect(async () => {
        for await (const _ of source.start(ctx)) {
          // drain
        }
      }).rejects.toThrow(`${file}:2`)
    })

    it('defaults a missing "meta" to an empty object', async () => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-')), 'nometa.jsonl')
      fs.writeFileSync(file, '{"item":"a"}\n{"item":"b","meta":{"lineId":"l2"}}\n')

      const source = makeSource(file)
      const envelopes: Envelope<string>[] = []
      for await (const env of source.start(ctx)) envelopes.push(toExchange(env))

      expect(envelopes[0]?.meta).toEqual({})
      expect(envelopes[1]?.meta).toEqual({ lineId: 'l2' })
    })
  })

  describe('resume', () => {
    const ctx = {
      run: { global: { project: { name: 'test', root: '/project' }, settings: {} } },
    } as unknown as SourceContext

    function makeSource(file: string, query: Record<string, string> = {}) {
      const uri: ParsedUri = {
        raw: `jsonl://${file}`,
        scheme: 'jsonl',
        host: file,
        path: file,
        query,
        fragment: '',
      }
      return createJsonlSource<number>(uri)
    }

    async function collectBatches(
      envs: AsyncIterable<ExchangeInput<number> | Envelope<number>>,
    ): Promise<number[][]> {
      const out: number[][] = []
      for await (const env of envs) {
        const e = toExchange(env)
        out.push(e.items ?? [itemOf(e)])
      }
      return out
    }

    it('with blank lines and batchSize=2 yields the tail of the full start output', async () => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-')), 'data.jsonl')
      const lines = [
        '{"item":1}',
        '',
        '{"item":2}',
        '{"item":3}',
        '',
        '{"item":4}',
        '{"item":5}',
        '{"item":6}',
      ]
      fs.writeFileSync(file, `${lines.join('\n')}\n`)

      const source = makeSource(file, { batchSize: '2' })
      const startBatches = await collectBatches(source.start(ctx))
      expect(startBatches).toEqual([
        [1, 2],
        [3, 4],
        [5, 6],
      ])

      const resume = source.resume
      if (!resume) throw new Error('jsonl source must support resume')
      const resumeBatches = await collectBatches(resume(ctx, 2))
      expect(resumeBatches).toEqual(startBatches.slice(1))
    })

    it('throws "invalid jsonl cursor" for a non-numeric cursor', async () => {
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-')), 'data.jsonl')
      fs.writeFileSync(file, '{"item":1}\n')

      const source = makeSource(file)
      const resume = source.resume
      if (!resume) throw new Error('jsonl source must support resume')
      await expect(collectBatches(resume(ctx, 'not-a-number'))).rejects.toThrow(
        'invalid jsonl cursor',
      )
    })
  })
})
