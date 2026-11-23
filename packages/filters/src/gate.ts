import type {
  Exchange,
  FilterContext,
  FilterDecision,
  FilterParams,
  GateOverrides,
  GatePlan,
} from '@mt/core'
import { GATE_EVENT, emitEvent, getVariable, readGatePlan } from '@mt/core'
import { defineBuiltinFilter, stringParam } from './builtin.js'
import type { BuiltinFilterDefinition } from './builtin.js'

/**
 * `filter://gate/<active>` — keeps the whole stream when the gate artifact's verdict equals
 * the gate name (or the run is forced), drops everything otherwise.
 *
 * The decision is an artifact projection leaving checkpoints untouched: a dropped segment is
 * a normal no-op, not an error. Config resolves from exchange variable `gate` -> `meta.gate`
 * -> URI params -> env -> settings; the artifact is read once per run attempt via
 * `readGatePlan` (cached by path + mtime), then again per-envelope only when that envelope
 * carries its own override.
 */
export const gate: BuiltinFilterDefinition = defineBuiltinFilter({
  id: 'FT020',
  name: 'gate',
  description:
    'Keeps the whole stream when the gate artifact verdict equals <active> (or force is on); drops everything otherwise',
  appliesTo: 'exchange',
  params: [
    { name: 'active', in: 'path', type: 'string', required: true },
    { name: 'artifact', in: 'query', type: 'string' },
    { name: 'force', in: 'query', type: 'boolean' },
  ],
  prepare: async (
    _input,
    params: FilterParams,
    ctx: FilterContext,
  ): Promise<(ex: Readonly<Exchange<unknown>>) => FilterDecision> => {
    const active = stringParam(params, 'active')

    const overrides: GateOverrides = {}
    if (typeof params.artifact === 'string') overrides.artifact = params.artifact
    if (typeof params.force === 'boolean') overrides.force = params.force

    const plan = readGatePlan(active, undefined, ctx, overrides)
    let failing = 0
    for (const passing of plan.chapters.values()) {
      if (!passing) failing += 1
    }

    ctx.run.logger.info(
      `gate active=${plan.active} verdict=${plan.verdict} forced=${plan.forced} skip=${plan.skip}`,
      { artifact: plan.artifact, chapters: plan.chapters.size, failing },
    )

    emitEvent(GATE_EVENT, {
      artifact: plan.artifact,
      active: plan.active,
      verdict: plan.verdict,
      forced: plan.forced,
      skip: plan.skip,
      chapters: { total: plan.chapters.size, failing },
    })

    const decide = (resolved: GatePlan): FilterDecision =>
      resolved.skip ? { keep: false, reason: `gate verdict=${resolved.verdict}` } : true

    return (ex) => {
      if (!hasGateOverride(ex)) return decide(plan)
      return decide(readGatePlan(active, ex, ctx, overrides))
    }
  },
})

/** True when the envelope carries its own gate config (variable `gate` or `meta.gate`). */
function hasGateOverride(ex: Readonly<Exchange<unknown>>): boolean {
  if (getVariable(ex, 'gate') !== undefined) return true
  const metaGate = ex.meta.gate
  return typeof metaGate === 'object' && metaGate !== null
}
