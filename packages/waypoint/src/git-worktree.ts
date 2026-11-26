import { registry } from '@mt/core'
import { createGitSource, createGitTarget } from '@mt/core/engine/git-inplace.js'
import {
  createGitWorktreeSource,
  createGitWorktreeTarget,
} from '@mt/core/engine/git-worktree-source.js'
import { annotateWaypoint } from './registration.js'

/**
 * Git Source/Target implementations live in @mt/core — they are generic wrappers
 * around any inner Source/Target and the core git engine. This module re-exports
 * them and owns the `git` URI scheme registration, which is waypoint's
 * responsibility.
 *
 * One scheme, two modes, dispatched by query param:
 * - `git://<path>?via=<scheme>&branch=…&commit=on-close` — worktree mode
 * - `git://?inner=<endpoint>&commit=on-close` — in-place mode (slot templates)
 */
export { GitWorktreeSource, GitWorktreeTarget } from '@mt/core/engine/git-worktree-source.js'
export { createGitWorktreeSource, createGitWorktreeTarget }
export { GitInplaceSource, GitInplaceTarget } from '@mt/core/engine/git-inplace.js'
export { createGitSource, createGitTarget }

// ---------------------------------------------------------------------------
// Module-level side effect: register git scheme
// ---------------------------------------------------------------------------

annotateWaypoint(createGitSource, {
  id: 'WT006',
  name: 'git source',
  description:
    'Reads the inner source inside a git worktree (git://…?via=<scheme>) or in place (git://?inner=<endpoint>).',
  schemes: ['git'],
  direction: 'source',
})
annotateWaypoint(createGitTarget, {
  id: 'WT006',
  name: 'git target',
  description:
    'Writes through the inner target inside a git worktree (git://…?via=<scheme>) or in the working tree with a scoped commit (git://?inner=<endpoint>&commit=on-close).',
  schemes: ['git'],
  direction: 'target',
})

registry.registerSource('git', createGitSource)
registry.registerTarget('git', createGitTarget)
