import { definePipeline, itemOf, log } from '@mt/core'
import { commitTiming, gitMessageCreator } from '@mt/tools'
import '@mt/waypoint'

/**
 * PIPE 13 — slots: run a plain pipe inside a template pipe.
 *
 * The host below says nothing about git: `range://` in, `.flatMap`, `md://` out. The second
 * argument of `definePipeline(config, template)` is a template pipe whose endpoints are slot
 * holes (`git://?slot=main`); the interpreter fills those holes with the host's real endpoints
 * and splices the template's steps (the message tool) next to the host target. The result is an
 * ordinary pipeline — same Runner, checkpoints and resume as any other pipe.
 *
 * `chapters/slots.md` is gitignored in this sample, so a run inside the checkout journals the
 * run to `.mt/history.jsonl` (`git add` refuses ignored paths) instead of committing. Run this
 * pipe from a throwaway git repo to see one scoped commit per run.
 */

const gitPipe = definePipeline({ id: 'pipe13-git' })
  .from('git://?slot=main')
  .use(gitMessageCreator)
  .around(commitTiming)
  .to('git://?slot=main&commit=on-close')

export default definePipeline({ id: 'pipe13-slots' }, gitPipe)
  .from('range://1..3')
  .flatMap(async (n: unknown) => [`slot line ${String(n)}`])
  .tap((env) => log.info('pipe13 slot line', { slotLine: itemOf(env) }))
  .to('md://./chapters/slots.md')
