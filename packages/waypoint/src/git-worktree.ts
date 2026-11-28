import { category, registry, useCase } from '@mt/core'
import type { ExchangeInput, ParsedUri, Source, SourceContext, Target } from '@mt/core'
import {
  createGitSource as createCoreGitSource,
  createGitTarget as createCoreGitTarget,
} from '@mt/core/engine/git-inplace.js'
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
 * - `git://?slot=<name>` — a slot-template hole (definition-time only, see below)
 */
export { GitWorktreeSource, GitWorktreeTarget } from '@mt/core/engine/git-worktree-source.js'
export { createGitWorktreeSource, createGitWorktreeTarget }
export { GitInplaceSource, GitInplaceTarget } from '@mt/core/engine/git-inplace.js'

/**
 * `git://?slot=<name>` without `via`/`inner` is a template hole: `applyTemplate` replaces
 * the whole endpoint URI with `git://?slot=<name>&inner=<host endpoint>` when it binds a
 * host pipeline, so resolution only has to succeed at definition time. The placeholder is
 * discarded by the builder (string endpoints keep only their URI) and must never run.
 */
function isSlotHole(uri: ParsedUri): boolean {
  return typeof uri.query.slot === 'string' && !uri.query.via && uri.query.inner === undefined
}

function slotHoleError(uri: ParsedUri): Error {
  return new Error(
    `git:// slot hole '${uri.raw}' cannot run on its own — it is filled by applyTemplate when a host pipeline is bound`,
  )
}

/** Source factory for `git://`: worktree, in-place, or a definition-time slot hole. */
export function createGitSource<T>(uri: ParsedUri): Source<T> {
  if (!isSlotHole(uri)) return createCoreGitSource<T>(uri)
  return {
    uri: uri.raw,
    lifestyle: 'resumable',
    start(_ctx: SourceContext): AsyncIterable<ExchangeInput<T>> {
      throw slotHoleError(uri)
    },
  }
}

/** Target factory for `git://`: worktree, in-place, or a definition-time slot hole. */
export function createGitTarget<T>(uri: ParsedUri): Target<T> {
  if (!isSlotHole(uri)) return createCoreGitTarget<T>(uri)
  return {
    uri: uri.raw,
    async open(): Promise<void> {
      throw slotHoleError(uri)
    },
    async write(): Promise<void> {},
    async close(): Promise<void> {},
  }
}

// ---------------------------------------------------------------------------
// Module-level side effect: register git scheme
// ---------------------------------------------------------------------------

annotateWaypoint(createGitSource, {
  id: 'WT006',
  name: 'git source',
  description:
    'Reads the inner source inside a git worktree (git://…?via=<scheme>) or in place (git://?inner=<endpoint>).',
  schemes: ['git'],
  useCase: useCase('UC024'),
  category: category(['workspace']),
  direction: 'source',
})
annotateWaypoint(createGitTarget, {
  id: 'WT006',
  name: 'git target',
  description:
    'Writes through the inner target inside a git worktree (git://…?via=<scheme>) or in the working tree with a scoped commit (git://?inner=<endpoint>&commit=on-close).',
  schemes: ['git'],
  useCase: useCase('UC025'),
  category: category(['workspace']),
  direction: 'target',
})

annotateWaypoint(createGitWorktreeSource, {
  id: 'WT006',
  name: 'git worktree source',
  description:
    'Worktree-mode git source (git://<path>?via=<scheme>); the git scheme dispatches here.',
  schemes: ['git'],
  useCase: useCase('UC024'),
  category: category(['workspace']),
  direction: 'source',
})
annotateWaypoint(createGitWorktreeTarget, {
  id: 'WT006',
  name: 'git worktree target',
  description: 'Worktree-mode git target (git://<path>?via=<scheme>&commit=on-close).',
  schemes: ['git'],
  useCase: useCase('UC025'),
  category: category(['workspace']),
  direction: 'target',
})

registry.registerSource('git', createGitSource)
registry.registerTarget('git', createGitTarget)
