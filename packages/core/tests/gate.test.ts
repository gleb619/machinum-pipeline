import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createExchange, setVariable } from '../src/exchange.js'
import type { GateOverrides, GatePlan } from '../src/gate.js'
import {
  GATE_EVENT,
  gateNeedsWork,
  readGatePlan,
  resolveGate,
  resolveGateConfig,
} from '../src/gate.js'
import type { RunContext, Settings } from '../src/types.js'

interface CtxInit {
  settings?: Settings
  env?: Record<string, string>
}

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'mt-gate-'))
}

function writeJson(root: string, rel: string, value: unknown): string {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
  return path
}

function makeCtx(root: string, init: CtxInit = {}): { run: RunContext } {
  const ctx = {
    run: {
      runId: 'run-gate',
      pipelineId: 'gate-test',
      startedAt: '2026-01-01T00:00:00.000Z',
      global: {
        project: { name: 'gate-test', root },
        defaults: {
          retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
          onError: 'fail-run',
          concurrency: 1,
        },
        settings: init.settings ?? {},
        env: init.env ?? {},
      },
      checkpoint: { stepId: 'root', depth: 0, path: [] },
      artifactsDir: root,
    },
  }
  return ctx as unknown as { run: RunContext }
}

const planOf = (root: string, verdict: string, forced = false): GatePlan =>
  resolveGate(
    { verdict, chapters: [] },
    { artifact: join(root, 'quality.json'), active: 'preprocess', forced },
  )

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolveGateConfig', () => {
  it('throws with the full resolution chain when nothing configures an artifact', () => {
    const root = tempRoot()
    expect(() => resolveGateConfig('preprocess', undefined, makeCtx(root))).toThrow(
      /gate\.artifact.*meta\.gate\.artifact.*artifact.*MT_GATE_PREPROCESS_ARTIFACT.*gates\.preprocess\.artifact/s,
    )
  })

  it('derives the env name from the gate name', () => {
    const root = tempRoot()
    vi.stubEnv('MT_GATE_PRE_PROCESS_ARTIFACT', 'from-env.json')
    const config = resolveGateConfig('pre.process', undefined, makeCtx(root))
    expect(config.artifact).toBe('from-env.json')
  })

  it('reads the artifact from settings and the force flag from a boolean setting', () => {
    const root = tempRoot()
    const ctx = makeCtx(root, {
      settings: { 'gates.preprocess.artifact': 'quality.json', 'gates.preprocess.force': true },
    })
    expect(resolveGateConfig('preprocess', undefined, ctx)).toEqual({
      artifact: 'quality.json',
      active: 'preprocess',
      forced: true,
    })
  })
})

describe('resolveGate', () => {
  it('skips when the verdict names another branch', () => {
    const plan = planOf(tempRoot(), 'translate')
    expect(plan.skip).toBe(true)
    expect(plan.forced).toBe(false)
  })

  it('runs when the verdict matches the active branch', () => {
    expect(planOf(tempRoot(), 'preprocess').skip).toBe(false)
  })

  it('runs a forced plan even when the verdict would skip it', () => {
    const plan = planOf(tempRoot(), 'translate', true)
    expect(plan.forced).toBe(true)
    expect(plan.skip).toBe(false)
  })

  it('treats a missing artifact as verdict missing', () => {
    const plan = resolveGate(undefined, {
      artifact: 'a.json',
      active: 'preprocess',
      forced: false,
    })
    expect(plan.verdict).toBe('missing')
    expect(plan.skip).toBe(true)
    expect(plan.chapters.size).toBe(0)
  })

  it('projects chapter rows, ignoring bad numbers and keeping pass:false', () => {
    const plan = resolveGate(
      {
        verdict: 'preprocess',
        chapters: [
          { n: 1 },
          { n: 2, pass: false },
          { n: '3' },
          { n: 3.5, pass: true },
          { n: Number.NaN },
          { n: 4, pass: 'yes' },
        ],
      },
      { artifact: 'a.json', active: 'preprocess', forced: false },
    )
    expect(plan.chapters.get(1)).toBe(true)
    expect(plan.chapters.get(2)).toBe(false)
    expect(plan.chapters.get(3.5)).toBe(true)
    expect(plan.chapters.get(4)).toBe(true)
    expect(plan.chapters.has(3)).toBe(false)
  })
})

describe('gateNeedsWork', () => {
  it('needs work unless the chapter is recorded as passing', () => {
    const plan = resolveGate(
      {
        verdict: 'preprocess',
        chapters: [
          { n: 1, pass: true },
          { n: 2, pass: false },
        ],
      },
      { artifact: 'a.json', active: 'preprocess', forced: false },
    )
    expect(gateNeedsWork(plan, 1)).toBe(false)
    expect(gateNeedsWork(plan, 2)).toBe(true)
    expect(gateNeedsWork(plan, 99)).toBe(true)
  })

  it('needs work for every chapter when forced', () => {
    const plan = resolveGate(
      { verdict: 'preprocess', chapters: [{ n: 1, pass: true }] },
      { artifact: 'a.json', active: 'preprocess', forced: true },
    )
    expect(gateNeedsWork(plan, 1)).toBe(true)
  })
})

describe('readGatePlan precedence', () => {
  it('lets env beat settings and an override beat env', () => {
    const root = tempRoot()
    writeJson(root, 'settings.json', { verdict: 'from-settings' })
    writeJson(root, 'env.json', { verdict: 'from-env' })
    writeJson(root, 'override.json', { verdict: 'from-override' })
    const ctx = makeCtx(root, { settings: { 'gates.g.artifact': 'settings.json' } })

    vi.stubEnv('MT_GATE_G_ARTIFACT', 'env.json')
    expect(readGatePlan('g', undefined, ctx).verdict).toBe('from-env')

    const overrides: GateOverrides = { artifact: 'override.json' }
    expect(readGatePlan('g', undefined, ctx, overrides).verdict).toBe('from-override')
  })

  it('lets the URI force override beat every other force source', () => {
    const root = tempRoot()
    writeJson(root, 'quality.json', { verdict: 'other' })
    const ctx = makeCtx(root, {
      settings: {
        'gates.g.artifact': 'quality.json',
        'gates.g.force': false,
        'gates.g.forceEnv': 'MT_FORCE_BRANCH',
        'gates.g.forceValue': 'g',
      },
      env: { MT_FORCE_BRANCH: 'g' },
    })
    expect(readGatePlan('g', undefined, ctx).forced).toBe(false)
    expect(readGatePlan('g', undefined, ctx, { force: true }).forced).toBe(true)
  })

  it('forces via forceEnv matching forceValue', () => {
    const root = tempRoot()
    writeJson(root, 'quality.json', { verdict: 'other' })
    const settings = {
      'gates.preprocess.artifact': 'quality.json',
      'gates.preprocess.forceEnv': 'MT_FORCE_BRANCH',
      'gates.preprocess.forceValue': 'preprocess',
    }

    const matching = makeCtx(root, { settings, env: { MT_FORCE_BRANCH: 'preprocess' } })
    const matchPlan = readGatePlan('preprocess', undefined, matching)
    expect(matchPlan.forced).toBe(true)
    expect(matchPlan.skip).toBe(false)

    const other = makeCtx(root, { settings, env: { MT_FORCE_BRANCH: 'translate' } })
    const otherPlan = readGatePlan('preprocess', undefined, other)
    expect(otherPlan.forced).toBe(false)
    expect(otherPlan.skip).toBe(true)
  })
})

describe('readGatePlan artifacts', () => {
  it('returns verdict missing for a missing file, skipping unless forced', () => {
    const root = tempRoot()
    const ctx = makeCtx(root, { settings: { 'gates.g.artifact': 'nope.json' } })
    const plan = readGatePlan('g', undefined, ctx)
    expect(plan.verdict).toBe('missing')
    expect(plan.skip).toBe(true)
    expect(readGatePlan('g', undefined, ctx, { force: true }).skip).toBe(false)
  })

  it('returns verdict missing for a malformed file', () => {
    const root = tempRoot()
    writeFileSync(join(root, 'bad.json'), '{ not json')
    const ctx = makeCtx(root, { settings: { 'gates.g.artifact': 'bad.json' } })
    expect(readGatePlan('g', undefined, ctx).verdict).toBe('missing')
  })

  it('resolves relative, absolute, URI and alias addresses against the project root', () => {
    const root = tempRoot()
    const path = writeJson(root, 'chapters/schema/quality.json', { verdict: 'preprocess' })
    const ctx = makeCtx(root, {
      settings: { uris: { q: 'md://./chapters/schema/quality.json' } },
    })

    const addresses = [
      'chapters/schema/quality.json',
      path,
      'md://./chapters/schema/quality.json',
      '@q',
    ]
    for (const artifact of addresses) {
      expect(readGatePlan('preprocess', undefined, ctx, { artifact }).verdict).toBe('preprocess')
    }
  })

  it('falls back to the raw string when an alias cannot be expanded', () => {
    const root = tempRoot()
    const ctx = makeCtx(root, { settings: { 'gates.g.artifact': '@unknown' } })
    expect(readGatePlan('g', undefined, ctx).verdict).toBe('missing')
  })

  it('invalidates the mtime cache when the file is rewritten', () => {
    const root = tempRoot()
    const path = writeJson(root, 'quality.json', { verdict: 'first' })
    const ctx = makeCtx(root, { settings: { 'gates.g.artifact': 'quality.json' } })
    expect(readGatePlan('g', undefined, ctx).verdict).toBe('first')

    writeFileSync(path, JSON.stringify({ verdict: 'other' }))
    const later = new Date(Date.now() + 10_000)
    utimesSync(path, later, later)

    expect(readGatePlan('g', undefined, ctx).verdict).toBe('other')
  })
})

describe('readGatePlan exchange overrides', () => {
  it('reads the gate override from an exchange variable', () => {
    const root = tempRoot()
    writeJson(root, 'var.json', { verdict: 'from-variable' })
    const ctx = makeCtx(root)
    const exchange = setVariable(createExchange({}), 'gate', {
      artifact: 'var.json',
      force: true,
    })
    const plan = readGatePlan('g', exchange, ctx)
    expect(plan.verdict).toBe('from-variable')
    expect(plan.forced).toBe(true)
  })

  it('reads the gate override from meta and lets the variable win', () => {
    const root = tempRoot()
    writeJson(root, 'meta.json', { verdict: 'from-meta' })
    writeJson(root, 'var.json', { verdict: 'from-variable' })
    const ctx = makeCtx(root)

    const withMeta = createExchange({}, { meta: { gate: { artifact: 'meta.json' } } })
    expect(readGatePlan('g', withMeta, ctx).verdict).toBe('from-meta')

    const both = setVariable(withMeta, 'gate', { artifact: 'var.json' })
    expect(readGatePlan('g', both, ctx).verdict).toBe('from-variable')
  })

  it('ignores invalid override shapes', () => {
    const root = tempRoot()
    const ctx = makeCtx(root)
    const exchange = setVariable(createExchange({}, { meta: { gate: [1, 2] } }), 'gate', 'nope')
    expect(() => readGatePlan('g', exchange, ctx)).toThrow(/no artifact configured/)
  })
})

describe('GATE_EVENT', () => {
  it('names the gate bus channel', () => {
    expect(GATE_EVENT).toBe('gate')
  })
})
