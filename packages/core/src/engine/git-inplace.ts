/**
 * `git://` in-place mode — the second mode of the same scheme (see
 * `docs/plans/slot-scheme.md` §4).
 *
 * Dispatch:
 * - `git://<path>?via=<scheme>` → worktree mode (`git-worktree-source.ts`, unchanged)
 * - `git://?inner=<endpoint>`    → in-place mode (this file): the inner endpoint runs
 *   directly in the operator's working tree, no worktree, no branch switch
 * - neither param                → clear error
 *
 * In-place mode exists for slot templates: a template wraps a host pipeline without
 * relocating its IO. The target writes through the inner target and, on close, commits
 * ONLY the inner target's resolved output root via a pathspec-scoped commit.
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import { getSetting } from '../settings.js'
import type {
  Exchange,
  ExchangeInput,
  Lifecycle,
  ParsedUri,
  Source,
  SourceContext,
  Target,
  TargetContext,
} from '../types.js'
import { registry } from '../uri.js'
import { createGitWorktreeSource, createGitWorktreeTarget } from './git-worktree-source.js'
import { autoCommitDetailed, execGit } from './git.js'

/** `?onNoGit=` policy: journal the run (default) or fail at `open()`. */
export type GitInplaceNoGitPolicy = 'journal' | 'fail'

/** Options of one in-place git target wrapper. */
export interface GitInplaceTargetOptions {
  /** Real endpoint URI (alias already expanded) the wrapper writes through. */
  readonly innerUri: string
  readonly commitOnClose: boolean
  /** `?message=` fallback, used when the last envelope carries no `meta.commitMessage`. */
  readonly message?: string
  /** `?branch=` — reported, never switched to; see {@link GitInplaceTarget}. */
  readonly branch?: string
  readonly onNoGit: GitInplaceNoGitPolicy
}

/** One `.mt/history.jsonl` row — the custom history kept when git cannot record a run. */
export interface GitHistoryEntry {
  ts: string
  runId: string
  pipelineId: string
  target: string
  count: number
  message: string
}

/**
 * True for the in-place form of `git://`: an `inner` endpoint and no `via`. Used by the
 * Runner to skip its own whole-project `commit=on-close` handling (the wrapper commits a
 * scoped pathspec itself; a second commit would sweep unrelated WIP).
 */
export function isInplaceGitUri(uri: ParsedUri): boolean {
  return (
    uri.scheme === 'git' &&
    typeof uri.query.inner === 'string' &&
    uri.query.inner !== '' &&
    !uri.query.via
  )
}

/**
 * In-place git Source: a pure passthrough. The inner source already reads the working
 * tree; this wrapper exists so the template URI stays lossless (and so `git://?inner=`
 * resolves for sources too).
 */
export class GitInplaceSource<T> implements Source<T> {
  readonly uri: string
  readonly lifestyle: Lifecycle
  resume?: (ctx: SourceContext, cursor: unknown) => AsyncIterable<ExchangeInput<T>>

  constructor(private readonly inner: Source<T>) {
    this.uri = inner.uri
    this.lifestyle = inner.lifestyle
    const resume = inner.resume
    if (resume) this.resume = (ctx, cursor) => resume.call(inner, ctx, cursor)
  }

  async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<T>> {
    yield* this.inner.start(ctx)
  }
}

/**
 * In-place git Target: delegates open/write/close to the inner target and, on close
 * (after the inner close), commits the inner target's output root.
 *
 * Scope: the resolved output root only, as a pathspec relative to the git toplevel —
 * never `git add -A`, so pre-staged and unrelated WIP stay out. `md://`-style directory
 * targets cover their subdirectories naturally (a directory pathspec is recursive).
 *
 * Message order: last written envelope's `meta.commitMessage` > `?message=` >
 * `mt(<pipelineId>): <n> envelopes [run <runId>]`.
 *
 * Branch: in-place mode never switches branches — the working tree belongs to the
 * operator. A `?branch=` that differs from HEAD is reported as a run warning and the
 * commit still lands on the current branch (unlike worktree mode, which owns its branch).
 *
 * No git / not a repo: `?onNoGit=journal` (default) appends one row to
 * `<project.root>/.mt/history.jsonl` and the run stays green; `?onNoGit=fail` throws at
 * `open()` with the underlying cause. A failed `git add`/`commit` (gitignored output,
 * hooks) warns + journals, never fails the run.
 */
export class GitInplaceTarget<T> implements Target<T> {
  readonly uri: string
  private opened = false
  private count = 0
  private lastEnvelopeMessage: string | undefined
  private gitRoot: string | undefined

  constructor(
    private readonly inner: Target<T>,
    private readonly options: GitInplaceTargetOptions,
  ) {
    this.uri = inner.uri
  }

  async open(ctx: TargetContext): Promise<void> {
    if (this.options.commitOnClose) await this.probeRepository(ctx)
    await this.inner.open(ctx)
    this.opened = true
  }

  async write(env: Exchange<T>, ctx: TargetContext): Promise<void> {
    if (!this.opened) {
      throw new Error('Target not opened. Call open() before write().')
    }
    await this.inner.write(env, ctx)
    this.count += 1
    const message = env.meta?.commitMessage
    this.lastEnvelopeMessage =
      typeof message === 'string' && message.trim() !== '' ? message : undefined
  }

  async close(ctx: TargetContext): Promise<void> {
    if (!this.opened) return
    this.opened = false

    await this.inner.close(ctx)
    if (!this.options.commitOnClose) return

    const message = this.commitMessage(ctx)
    if (!this.gitRoot) {
      this.journal(ctx, message, 'no git repository')
      return
    }

    await this.warnOnBranchMismatch(ctx)

    const pathspec = this.outputPathspec(ctx)
    if (pathspec === undefined) {
      this.journal(ctx, message, 'output root is outside the git repository')
      return
    }

    const result = await autoCommitDetailed(this.gitRoot, message, [pathspec])
    if (result.status === 'committed') {
      ctx.run.logger.info(
        `[git-inplace] committed ${this.count} envelope(s) under '${pathspec}' on the current branch`,
      )
      return
    }
    if (result.status === 'nothing') return
    const detail = result.detail || result.status
    ctx.run.logger.warn(`[git-inplace] commit failed (${result.status}): ${detail}`)
    this.journal(ctx, message, `commit failed: ${result.status}`)
  }

  /** Detect the repo at open so `onNoGit=fail` fails before the inner target writes. */
  private async probeRepository(ctx: TargetContext): Promise<void> {
    const root = ctx.run.global.project.root
    const result = await execGit(root, ['rev-parse', '--show-toplevel'])
    const toplevel = result.stdout.trim()
    if (result.exitCode === 0 && toplevel !== '') {
      this.gitRoot = toplevel
      return
    }
    const cause = result.stderr.trim() || `git rev-parse --show-toplevel failed in ${root}`
    if (this.options.onNoGit === 'fail') {
      throw new Error(
        `[git-inplace] '${root}' is not inside a git repository (${cause}); git:// in-place mode needs a repository unless ?onNoGit=journal (the default) is set`,
      )
    }
    ctx.run.logger.warn(
      `[git-inplace] no git repository for '${root}' (${cause}); recording the run in .mt/history.jsonl`,
    )
  }

  private commitMessage(ctx: TargetContext): string {
    if (this.lastEnvelopeMessage) return this.lastEnvelopeMessage
    if (this.options.message) return this.options.message
    return `mt(${ctx.run.pipelineId}): ${this.count} envelopes [run ${ctx.run.runId}]`
  }

  private async warnOnBranchMismatch(ctx: TargetContext): Promise<void> {
    const requested = this.options.branch
    if (!requested || !this.gitRoot) return
    const current = await execGit(this.gitRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const branch = current.stdout.trim()
    if (current.exitCode !== 0 || branch === '' || branch === requested) return
    ctx.run.logger.warn(
      `[git-inplace] ?branch=${requested} ignored: in-place mode commits on the current branch '${branch}'`,
    )
  }

  /**
   * Output root of the inner target as a pathspec relative to the git toplevel. Paths are
   * resolved against the project root (which may be a subdirectory of the repo), so a
   * monorepo project commits `samples/sample2-practical/chapters`, not `chapters`.
   */
  private outputPathspec(ctx: TargetContext): string | undefined {
    if (!this.gitRoot) return undefined
    let parsed: ParsedUri
    try {
      parsed = registry.parse(this.options.innerUri)
    } catch {
      return undefined
    }
    const rawPath = parsed.path || parsed.host
    if (rawPath === '') return undefined
    const absolute = resolveOutputRoot(
      rawPath,
      getSetting<string>(ctx.run.global.settings, 'waypoint', parsed.scheme, 'defaultFolder'),
      ctx.run.global.project.root,
    )
    const rel = relative(this.gitRoot, absolute)
    if (rel === '') return '.'
    if (rel.startsWith('..') || isAbsolute(rel)) return undefined
    return rel
  }

  private journal(ctx: TargetContext, message: string, reason: string): void {
    const entry: GitHistoryEntry = {
      ts: new Date().toISOString(),
      runId: ctx.run.runId,
      pipelineId: ctx.run.pipelineId,
      target: this.options.innerUri,
      count: this.count,
      message,
    }
    const file = join(ctx.run.global.project.root, '.mt', 'history.jsonl')
    try {
      mkdirSync(dirname(file), { recursive: true })
      // One O_APPEND write per row: concurrent runs interleave whole lines, never bytes.
      appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8')
      ctx.run.logger.warn(`[git-inplace] ${reason}; appended history to '${file}'`)
    } catch (err) {
      ctx.run.logger.warn(`[git-inplace] ${reason}; failed to write '${file}': ${err}`)
    }
  }
}

/**
 * Resolve a waypoint output path against the project root and settings.
 * Mirrors `resolveWaypointPath` in `@mt/waypoint` (core cannot import it).
 */
function resolveOutputRoot(
  rawPath: string,
  defaultFolder: string | undefined,
  projectRoot: string,
): string {
  if (isAbsolute(rawPath)) return rawPath
  if (!defaultFolder) return resolve(projectRoot, rawPath)
  if (rawPath.includes('/') || rawPath.includes('\\')) return resolve(projectRoot, rawPath)
  if (rawPath.includes('*') || rawPath.includes('?') || rawPath.includes('[')) {
    return resolve(projectRoot, rawPath)
  }
  return resolve(projectRoot, defaultFolder, rawPath)
}

function readInnerUri(uri: ParsedUri): string {
  const inner = uri.query.inner
  if (!inner) {
    throw new Error(
      `git:// in-place mode needs an 'inner' query param naming the real endpoint: ${uri.raw}`,
    )
  }
  return inner
}

/** Resolve a `git://?inner=` URI into an in-place Source. */
export function createGitInplaceSource<T>(uri: ParsedUri): Source<T> {
  const innerUri = registry.expandAliases(readInnerUri(uri), undefined)
  return new GitInplaceSource(registry.resolveSource<T>(innerUri))
}

/** Resolve a `git://?inner=` URI into an in-place Target. */
export function createGitInplaceTarget<T>(uri: ParsedUri): Target<T> {
  const innerUri = registry.expandAliases(readInnerUri(uri), undefined)
  return new GitInplaceTarget(registry.resolveTarget<T>(innerUri), {
    innerUri,
    commitOnClose: uri.query.commit === 'on-close',
    message: uri.query.message,
    branch: uri.query.branch,
    onNoGit: uri.query.onNoGit === 'fail' ? 'fail' : 'journal',
  })
}

/** Source factory for the whole `git` scheme: `via` → worktree, `inner` → in-place. */
export function createGitSource<T>(uri: ParsedUri): Source<T> {
  if (uri.query.via) return createGitWorktreeSource<T>(uri)
  if (isInplaceGitUri(uri)) return createGitInplaceSource<T>(uri)
  throw new Error(
    `git:// URI missing required 'via' query param (worktree mode) or 'inner' query param (in-place mode): ${uri.raw}`,
  )
}

/** Target factory for the whole `git` scheme: `via` → worktree, `inner` → in-place. */
export function createGitTarget<T>(uri: ParsedUri): Target<T> {
  if (uri.query.via) return createGitWorktreeTarget<T>(uri)
  if (isInplaceGitUri(uri)) return createGitInplaceTarget<T>(uri)
  throw new Error(
    `git:// URI missing required 'via' query param (worktree mode) or 'inner' query param (in-place mode): ${uri.raw}`,
  )
}
