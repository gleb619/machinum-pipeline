import { definePipeline, itemOf, log, pipe } from '@mt/core'
import '@mt/filters'
import '@mt/waypoint'

/**
 * PIPE 12 — filters: keep/drop steps that never fail a run.
 *
 * A filter is a named predicate over one exchange. It returns keep or drop; a drop is a
 * normal, observable outcome (the item simply does not continue), never an error. Three
 * spellings are shown on a numeric stream so the counts are easy to follow:
 *
 *   range://1..10
 *     → .subflow('filter://odd')        named builtin, keeps 1, 3, 5, 7, 9
 *     → .filter((ex) => …)              inline predicate sugar, drops 5
 *     → .subflow(child, pipe())         child pipeline with one more named filter,
 *                                       'filter://gt/3' keeps 7 and 9
 *     → md://./chapters/filters.md
 *
 * `import '@mt/filters'` registers the builtins as a side effect, exactly like `@mt/waypoint`
 * registers the URI schemes. `mt run` does this for you; the explicit import keeps the module
 * self-contained. See docs/steering/filters.md.
 */

// A child pipeline is steps-only (no `.from()`), so it receives the parent stream and hands
// the survivors back; `pipe()` is just `definePipeline()` with child-oriented naming.
const greaterThanThree = pipe({ id: 'pipe12-filter-child' })
  .subflow('filter://gt/3')
  .tap((env) => log.info('pipe12 child kept', { childValue: itemOf(env) }))

export default definePipeline({ id: 'pipe12-filters' })
  .from('range://1..10')
  .subflow('filter://odd')
  .filter((ex) => (itemOf(ex) as number) !== 5)
  .subflow(greaterThanThree)
  .tap((env) => log.info('pipe12 filter kept', { keptValue: itemOf(env) }))
  .to('md://./chapters/filters.md')
