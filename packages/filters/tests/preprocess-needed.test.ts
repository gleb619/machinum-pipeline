import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveFilter, toExchange } from '@mt/core'
import type { Exchange, FilterContext, FilterParams } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import '../src/index.js'

let root: string
const emptyCtx = {} as FilterContext
const projectCtx = (projectRoot: string = root): FilterContext =>
  ({ run: { global: { project: { root: projectRoot } } } }) as unknown as FilterContext

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mt-preprocess-needed-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

async function planFile(name: string, content: string): Promise<string> {
  const file = join(root, name)
  await writeFile(file, content, 'utf-8')
  return file
}

/** Run the filter's prepare over a single envelope, then judge it. */
async function keeps(uri: string, context: FilterContext = emptyCtx): Promise<boolean> {
  const resolved = resolveFilter(uri)
  if (!('prepare' in resolved.filter)) throw new Error(`'${uri}' is not a stateful filter`)
  const env = toExchange({ id: 'ex-0', item: 'chapter' }) as Exchange<unknown>
  const input = (async function* () {
    yield env
  })()
  const predicate = await resolved.filter.prepare(input, resolved.params, context)
  return (await predicate(env, resolved.params, context)) === true
}

function query(plan: string, extra = ''): string {
  return `filter://preprocess-needed?plan=${encodeURIComponent(plan)}${extra}`
}

describe('filter://preprocess-needed', () => {
  it('requires the plan parameter', () => {
    expect(() => resolveFilter('filter://preprocess-needed')).toThrow(/requires parameter 'plan'/)
  })

  it('declares plan and force, force defaulting to false', async () => {
    const plan = await planFile('params.json', JSON.stringify({ verdict: 'translate' }))
    expect(resolveFilter(query(plan)).params).toEqual({ plan, force: false })
    expect(resolveFilter(query(plan, '&force=true')).params).toEqual({ plan, force: true })
  })

  it('rejects an unknown option', () => {
    expect(() => resolveFilter(query('/tmp/quality.json', '&nope=1'))).toThrow(
      /has no option 'nope'/,
    )
  })

  it('keeps the stream when the verdict is preprocess', async () => {
    const file = await planFile('keep.json', JSON.stringify({ verdict: 'preprocess' }))
    expect(await keeps(query(file))).toBe(true)
  })

  it('drops the stream when the verdict is translate', async () => {
    const file = await planFile('drop.json', JSON.stringify({ verdict: 'translate' }))
    expect(await keeps(query(file))).toBe(false)
  })

  it('drops the stream when the artifact is missing', async () => {
    expect(await keeps(query(join(root, 'missing.json')))).toBe(false)
  })

  it('drops the stream when the artifact is unreadable (a directory)', async () => {
    const dir = join(root, 'a-directory')
    await mkdir(dir, { recursive: true })
    expect(await keeps(query(dir))).toBe(false)
  })

  it('drops the stream when the artifact is not valid JSON', async () => {
    const file = await planFile('broken.json', '{ not json')
    expect(await keeps(query(file))).toBe(false)
  })

  it('drops the stream when the verdict key is absent', async () => {
    const file = await planFile('no-verdict.json', JSON.stringify({ chapters: [] }))
    expect(await keeps(query(file))).toBe(false)
  })

  it('keeps everything when force=true, regardless of the artifact', async () => {
    const file = await planFile('forced.json', JSON.stringify({ verdict: 'translate' }))
    expect(await keeps(query(file, '&force=true'))).toBe(true)
    expect(await keeps(query(join(root, 'missing.json'), '&force=true'))).toBe(true)
  })

  it('resolves a relative plan against the project root', async () => {
    await mkdir(join(root, 'schema'), { recursive: true })
    await writeFile(join(root, 'schema', 'quality.json'), JSON.stringify({ verdict: 'preprocess' }))
    expect(await keeps(query('schema/quality.json'), projectCtx())).toBe(true)
    expect(await keeps(query('schema/absent.json'), projectCtx())).toBe(false)
  })

  it('is registered as a stateful exchange filter', async () => {
    const plan = await planFile('contract.json', JSON.stringify({ verdict: 'preprocess' }))
    const { filter } = resolveFilter(query(plan))
    expect('prepare' in filter).toBe(true)
    expect(filter.appliesTo).toBe('exchange')
  })

  it('exposes params to prepare with the force flag applied', async () => {
    const plan = await planFile('prepare.json', JSON.stringify({ verdict: 'translate' }))
    const { filter, params } = resolveFilter(query(plan))
    if (!('prepare' in filter)) throw new Error('expected prepare')
    const input = (async function* () {})()
    const env = toExchange({ id: 'ex-0', item: 1 }) as never

    expect(
      (await (await filter.prepare(input, params, emptyCtx))(env, params, emptyCtx)) === true,
    ).toBe(false)

    const forced: FilterParams = { ...params, force: true }
    const forcedPredicate = await filter.prepare(input, forced, emptyCtx)
    expect((await forcedPredicate(env, forced, emptyCtx)) === true).toBe(true)
  })
})
