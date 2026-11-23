import { readFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { FilterContext, FilterParams, FilterPredicate } from '@mt/core'
import { defineBuiltinFilter, stringParam } from './builtin.js'
import type { BuiltinFilterDefinition } from './builtin.js'

/** Absolute plan path as-is; a relative one resolves against the project root. */
function resolvePlanPath(plan: string, ctx: FilterContext): string {
  return isAbsolute(plan) ? plan : resolve(ctx.run.global.project.root, plan)
}

/**
 * The gate verdict, or `undefined` when the artifact is missing, unreadable or malformed.
 * Read once in the pre-pass, never per envelope.
 */
async function readVerdict(file: string): Promise<string | undefined> {
  try {
    const raw = await readFile(file, 'utf-8')
    const artifact = JSON.parse(raw) as { verdict?: unknown }
    return typeof artifact.verdict === 'string' ? artifact.verdict : undefined
  } catch {
    return undefined
  }
}

/**
 * `filter://preprocess-needed?plan=<path>[&force=true]` — the stage gate of a book pipeline:
 * keeps the whole stream only when the quality artifact verdict is `preprocess`, drops
 * everything otherwise (including a missing, unreadable or malformed artifact).
 *
 * `force=true` keeps everything regardless of the artifact, mirroring a forced branch.
 * The artifact is read once by `prepare`, so the predicate is a constant; no I/O per envelope.
 */
export const preprocessNeeded: BuiltinFilterDefinition = defineBuiltinFilter({
  id: 'FT019',
  name: 'preprocess-needed',
  description:
    "Keeps the whole stream only when the quality artifact verdict is 'preprocess' (or force=true); drops everything otherwise",
  appliesTo: 'exchange',
  params: [
    { name: 'plan', in: 'query', type: 'string', required: true },
    { name: 'force', in: 'query', type: 'boolean', default: false },
  ],
  prepare: async (_input, params: FilterParams, ctx: FilterContext): Promise<FilterPredicate> => {
    if (params.force === true) return () => true
    const plan = stringParam(params, 'plan')
    const verdict = await readVerdict(resolvePlanPath(plan, ctx))
    return () => verdict === 'preprocess'
  },
})
