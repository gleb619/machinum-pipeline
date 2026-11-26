/**
 * Slot template sources written once by `mt init` (see `docs/plans/slot-scheme.md` §1, §5).
 *
 * These are plain TypeScript texts, not loaded here: the CLI writes each to its project
 * file (`slots/git.ts`, `slots/metrics.ts`) only when the file is missing, so the operator
 * can edit it freely. The generator lives in `@mt/waypoint` because a template is a
 * pipeline of Source/Target endpoints; the tools it references stay in `@mt/tools`.
 */

// Specifiers are interpolated so the assembled `mt` package (packages/mt/scripts/assemble.mjs)
// does not rewrite them inside these template strings: they are the project's imports, not ours.
const CORE = '@mt/core'
const TOOLS = '@mt/tools'

/**
 * `slots/git.ts`: `gitPipe` is the git flow (message tool + timing interceptor + in-place
 * `git://` target that commits on close). `slotPipe` is the template `mt.json` binds — the
 * interpreter replaces its placeholder `inner=` with each bound pipe's real endpoints.
 */
export function gitSlotTemplateSource(): string {
  return `// slots/git.ts - written once by mt init; edit freely.
import { definePipeline } from '${CORE}'
import { commitTiming, gitMessageCreator } from '${TOOLS}'

// The git flow. Both endpoints are slot holes: the interpreter fills the reserved inner=
// param with the host pipe's real endpoint, so the wrapper never relocates IO.
export const gitPipe = definePipeline({ id: 'pipe-git' })
  .from('git://?slot=main')
  .use(gitMessageCreator)
  .around(commitTiming)
  .to('git://?slot=main&commit=on-close')

// The template mt.json binds. Its endpoints only need to be slot holes; the placeholder
// inner= left by the composition is replaced when the interpreter fills the hole with a
// real host endpoint, so only the git flow survives.
export const slotPipe = definePipeline({ id: 'pipe-template' }, gitPipe)
  .from('git://?slot=main')
  .to('git://?slot=main&commit=on-close')
`
}

/**
 * `slots/metrics.ts`: pass-through slots plus a `metrics` bus event per tool invocation.
 * The host pipe keeps its own endpoints; only the interceptor is added.
 */
export function metricsSlotTemplateSource(): string {
  return `// slots/metrics.ts - written once by mt init; edit freely.
import { definePipeline } from '${CORE}'
import { metricsAround } from '${TOOLS}'

// Pass-through holes: the host pipe keeps its endpoints. metricsAround publishes one
// metrics bus event per tool invocation (counts and duration) next to the engine recorder.
export const slotPipe = definePipeline({ id: 'pipe-metrics' })
  .from('slot://?slot=main')
  .around(metricsAround)
  .to('slot://?slot=main')
`
}
