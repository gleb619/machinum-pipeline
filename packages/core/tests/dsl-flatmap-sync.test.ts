import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { definePipeline } from '../src/dsl.js'
import { Runner } from '../src/engine/runner.js'
import { createExchange, itemOf } from '../src/exchange.js'
import type { Exchange, GlobalContext, Pipeline, Source, Target } from '../src/types.js'

const inputs: Exchange<unknown>[] = []
const outputs: Exchange<unknown>[] = []

const inSource: Source<unknown> = {
  uri: 'flatmap-sync-in://x',
  lifestyle: 'resumable',
  async *start() {
    for (const e of inputs) yield e
  },
  async *resume() {
    for (const e of inputs) yield e
  },
}

const outTarget: Target<unknown> = {
  uri: 'flatmap-sync-out://x',
  async open() {},
  async write(ex) {
    outputs.push(ex)
  },
  async close() {},
}

function global(root: string): GlobalContext {
  return {
    project: { name: 't', root },
    defaults: {
      retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
      onError: 'fail-run',
      concurrency: 1,
    },
    settings: {},
    env: {},
  }
}

function fanOut(id: string): Pipeline {
  return definePipeline({ id })
    .from(inSource)
    .flatMap((item: unknown) => [item, `${String(item)}-b`])
    .to(outTarget) as Pipeline
}

async function fanOutAsync(id: string): Promise<Pipeline> {
  return definePipeline({ id })
    .from(inSource)
    .flatMap(async (item: unknown) => [item, `${String(item)}-b`])
    .to(outTarget) as Pipeline
}

describe('flatMap accepts a sync or an async producer', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-flatmap-sync-'))
    inputs.length = 0
    outputs.length = 0
  })

  it('a sync producer fans out exactly like an async one', async () => {
    inputs.push(createExchange('a', { id: 'a', meta: {}, variables: [] }))

    await new Runner(fanOut('flatmap-sync'), global(root)).start()
    const syncOutputs = outputs.map((o) => ({ id: o.id, item: itemOf(o), meta: o.meta }))

    outputs.length = 0
    await new Runner(await fanOutAsync('flatmap-async'), global(root)).start()
    const asyncOutputs = outputs.map((o) => ({ id: o.id, item: itemOf(o), meta: o.meta }))

    expect(syncOutputs).toEqual([
      { id: 'a.0', item: 'a', meta: { parentId: 'a' } },
      { id: 'a.1', item: 'a-b', meta: { parentId: 'a' } },
    ])
    expect(syncOutputs).toEqual(asyncOutputs)
  })

  it('a sync producer returning an empty array drops the envelope', async () => {
    inputs.push(createExchange('a', { id: 'a', meta: {}, variables: [] }))

    const pipeline = definePipeline({ id: 'flatmap-empty' })
      .from(inSource)
      .flatMap(() => [])
      .to(outTarget) as Pipeline

    await new Runner(pipeline, global(root)).start()

    expect(outputs).toHaveLength(0)
  })
})
