// slots/git.ts - written once by mt init; edit freely.
import { definePipeline } from '@mt/core'
import { commitTiming, gitMessageCreator } from '@mt/tools'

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
