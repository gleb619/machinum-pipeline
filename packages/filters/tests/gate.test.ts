import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BusEvent, Exchange, FilterContext, FilterDecision } from '@mt/core'
import { GATE_EVENT, resolveFilter, setVariable, subscribeEvent, toExchange } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../src/index.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function harness(settings: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mt-gate-'))
  roots.push(root)
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  const ctx = {
    run: {
      runId: 'run-gate',
      pipelineId: 'gate-tests',
      startedAt: new Date(0).toISOString(),
      global: { project: { name: 'gate-tests', root }, settings, env },
      checkpoint: { stepId: 'gate', depth: 0, path: [] },
      logger,
      artifactsDir: root,
    },
    step: { stepId: 'gate', name: 'gate', type: 'filter', index: 0 },
  } as unknown as FilterContext
  return { root, ctx, logger }
}

function artifact(root: string, value: unknown, fileName = 'quality.json'): void {
  writeFileSync(join(root, fileName), JSON.stringify(value))
}

function blankExchange(id = 'ex-1'): Exchange<unknown> {
  return toExchange({ id, item: 'chapter' })
}

async function prepare(h: ReturnType<typeof harness>, uri: string) {
  const resolved = resolveFilter(uri)
  if (!('prepare' in resolved.filter)) throw new Error(`'${uri}' is not a stateful filter`)
  const input = (async function* () {
    // The gate pre-pass reads no input; it only resolves the artifact.
  })()
  const predicate = await resolved.filter.prepare(input, resolved.params, h.ctx)
  return { predicate, params: resolved.params }
}

async function decide(
  h: ReturnType<typeof harness>,
  uri: string,
  ex: Exchange<unknown> = blankExchange(),
): Promise<FilterDecision> {
  const { predicate, params } = await prepare(h, uri)
  return predicate(ex, params, h.ctx)
}

describe('filter://gate', () => {
  it('keeps when the verdict equals the gate name and drops otherwise', async () => {
    const keep = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(keep.root, { verdict: 'preprocess' })
    expect(await decide(keep, 'filter://gate/preprocess')).toBe(true)

    const drop = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(drop.root, { verdict: 'translate' })
    expect(await decide(drop, 'filter://gate/preprocess')).toEqual({
      keep: false,
      reason: 'gate verdict=translate',
    })
  })

  it('forces a run via the ?force=true query option', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(h.root, { verdict: 'translate' })
    expect(await decide(h, 'filter://gate/preprocess?force=true')).toBe(true)
  })

  it('forces a run via MT_GATE_PREPROCESS_FORCE', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(h.root, { verdict: 'translate' })
    h.ctx.run.global.env.MT_GATE_PREPROCESS_FORCE = 'true'
    expect(await decide(h, 'filter://gate/preprocess')).toBe(true)
  })

  it('forces a run via the forceEnv/forceValue settings pair', async () => {
    const h = harness({
      'gates.preprocess.artifact': 'quality.json',
      'gates.preprocess.forceEnv': 'MY_FORCE_BRANCH',
      'gates.preprocess.forceValue': 'preprocess',
    })
    artifact(h.root, { verdict: 'translate' })
    h.ctx.run.global.env.MY_FORCE_BRANCH = 'preprocess'
    expect(await decide(h, 'filter://gate/preprocess')).toBe(true)
  })

  it('lets ?artifact= override the settings artifact', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(h.root, { verdict: 'translate' })
    artifact(h.root, { verdict: 'preprocess' }, 'override.json')
    expect(await decide(h, 'filter://gate/preprocess?artifact=override.json')).toBe(true)
  })

  it('drops with verdict missing when the artifact file does not exist', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'missing.json' })
    expect(await decide(h, 'filter://gate/preprocess')).toEqual({
      keep: false,
      reason: 'gate verdict=missing',
    })
  })

  it('throws from prepare when no artifact is configured, naming the chain', async () => {
    const h = harness()
    await expect(decide(h, 'filter://gate/noartifact')).rejects.toThrow(/no artifact configured/)
    await expect(decide(h, 'filter://gate/noartifact')).rejects.toThrow(
      /MT_GATE_NOARTIFACT_ARTIFACT/,
    )
  })

  it('logs one INFO line and emits one gate event per prepare', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(h.root, {
      verdict: 'preprocess',
      chapters: [
        { n: 1, pass: true },
        { n: 2, pass: false },
        { n: 3, pass: false },
      ],
    })

    const seen: BusEvent[] = []
    const unsubscribe = subscribeEvent(GATE_EVENT, (event) => {
      seen.push(event)
    })
    const baseline = seen.length
    await decide(h, 'filter://gate/preprocess')
    unsubscribe()

    expect(h.logger.info).toHaveBeenCalledTimes(1)
    expect(h.logger.info).toHaveBeenCalledWith(
      'gate active=preprocess verdict=preprocess forced=false skip=false',
      { artifact: 'quality.json', chapters: 3, failing: 2 },
    )
    expect(seen.length - baseline).toBe(1)
    expect(seen.at(-1)?.payload).toEqual({
      artifact: 'quality.json',
      active: 'preprocess',
      verdict: 'preprocess',
      forced: false,
      skip: false,
      chapters: { total: 3, failing: 2 },
    })
  })

  it('honours an exchange variable `gate.force` override per envelope', async () => {
    const h = harness({ 'gates.preprocess.artifact': 'quality.json' })
    artifact(h.root, { verdict: 'translate' })
    const forced = setVariable(blankExchange(), 'gate', { force: true })
    expect(await decide(h, 'filter://gate/preprocess', forced)).toBe(true)
  })

  it('rejects an unknown query option at resolve time', () => {
    expect(() => resolveFilter('filter://gate/preprocess?nope=1')).toThrow(/has no option 'nope'/)
  })

  it('requires the active path parameter at resolve time', () => {
    expect(() => resolveFilter('filter://gate')).toThrow(/requires parameter 'active'/)
  })
})
