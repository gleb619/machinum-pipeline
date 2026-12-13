import {
  category,
  defineStage,
  defineTool,
  execGit,
  itemArg,
  metaArg,
  tool,
  withMeta,
} from '@mt/core'
import type { Exchange, ExchangeMeta, Stage, Tool, ToolContext } from '@mt/core'
import { toolStageChain } from '../core/stage-chain.js'

/** Options for {@link createGitStage} / the default `gitStage` tool. */
export interface GitStageOptions {
  /** Pathspecs to stage (`git add -- <pathspecs>`). Falls back to `meta.gitPaths`, then `git add -A`. */
  pathspecs?: string[]
  /** Working directory of the git command; defaults to `ctx.run.global.project.root`, then `process.cwd()`. */
  repoRoot?: string
}

/** Options for {@link createGitReset} / the default `gitReset` tool. */
export interface GitResetOptions {
  /** Reset mode: `soft` keeps index+worktree, `mixed` keeps worktree, `hard` discards worktree changes. */
  mode?: 'soft' | 'mixed' | 'hard'
  /** Ref to reset to; defaults to `HEAD`. */
  ref?: string
  /** Pathspecs limiting what is reset (`git reset <mode> <ref> -- <pathspecs>`). */
  pathspecs?: string[]
  /** Working directory of the git command; defaults to `ctx.run.global.project.root`, then `process.cwd()`. */
  repoRoot?: string
}

/** Options for {@link createGitCommit} / the default `gitCommit` tool. */
export interface GitCommitOptions {
  /** Commit message; falls back to `meta.commitMessage`/`meta.message`, then a generated message. */
  message?: string
  /** Stage before committing (pathspec-scoped like gitStage); defaults to true. */
  stage?: boolean
  /** Pathspecs limiting what is staged. Falls back to `meta.gitPaths`, then `git add -A`. */
  pathspecs?: string[]
  /** Working directory of the git command; defaults to `ctx.run.global.project.root`, then `process.cwd()`. */
  repoRoot?: string
}

function resolveRepoRoot(ctx: ToolContext, options?: { repoRoot?: string }): string {
  return options?.repoRoot ?? ctx.run.global.project.root ?? process.cwd()
}

async function assertGitRepo(repoRoot: string): Promise<void> {
  const res = await execGit(repoRoot, ['rev-parse', '--show-toplevel'])
  if (res.exitCode !== 0) {
    throw new Error(
      `not a git repository: ${repoRoot} (${res.stderr.trim() || `exit ${res.exitCode}`})`,
    )
  }
}

/** Pathspecs from `meta.gitPaths` (string or string[]); undefined when absent. */
function pathspecsFromMeta(meta: ExchangeMeta): string[] | undefined {
  const value = meta.gitPaths
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.filter((p): p is string => typeof p === 'string')
  return undefined
}

function gitFailure(action: string, stderr: string): Error {
  return new Error(`git ${action} failed: ${stderr.trim() || 'unknown error'}`)
}

/** Stage payload: the verified repository and the pathspecs to stage. */
interface GitStageVerified {
  env: Exchange<string>
  repoRoot: string
  pathspecs: string[] | undefined
}

/** Stage payload after `count`: the number of staged files. */
interface GitStageCounted extends GitStageVerified {
  count: number
}

/**
 * Creates a `git-stage` tool (TL258). Stages changes in a git repository via `git add`.
 *
 * Pathspecs come from options, falling back to the envelope `meta.gitPaths` (string or
 * string[]), falling back to `git add -A` in the resolved repo root. On success sets
 * `gitStaged` in the envelope meta to the number of staged files. Throws with the git
 * stderr on failure. Items pass through unchanged.
 */
export function createGitStage(options: GitStageOptions = {}): Tool<string, string> {
  const stages: [
    Stage<Exchange<string>, GitStageVerified, ToolContext>,
    Stage<GitStageVerified, GitStageVerified, ToolContext>,
    Stage<GitStageVerified, GitStageCounted, ToolContext>,
    Stage<GitStageCounted, Exchange<string>, ToolContext>,
  ] = [
    defineStage<Exchange<string>, GitStageVerified, ToolContext>('verify', async (env, ctx) => {
      const repoRoot = resolveRepoRoot(ctx, options)
      await assertGitRepo(repoRoot)
      return { env, repoRoot, pathspecs: options.pathspecs ?? pathspecsFromMeta(env.meta) }
    }),
    defineStage<GitStageVerified, GitStageVerified, ToolContext>('stage', async (s, ctx) => {
      ctx.run.logger.info(
        `[git-stage] staging ${s.pathspecs ? s.pathspecs.join(' ') : '-A'} in ${s.repoRoot}`,
      )
      const add = s.pathspecs
        ? await execGit(s.repoRoot, ['add', '--', ...s.pathspecs])
        : await execGit(s.repoRoot, ['add', '-A'])
      if (add.exitCode !== 0) throw gitFailure('add', add.stderr)
      return s
    }),
    defineStage<GitStageVerified, GitStageCounted, ToolContext>('count', async (s) => {
      const staged = await execGit(s.repoRoot, ['diff', '--cached', '--name-only'])
      const count = staged.exitCode === 0 ? staged.stdout.split('\n').filter(Boolean).length : 0
      return { ...s, count }
    }),
    defineStage<GitStageCounted, Exchange<string>, ToolContext>('record', (s) =>
      withMeta(s.env, { gitStaged: s.count }),
    ),
  ]

  return defineTool<string, string>({
    name: 'git-stage',
    version: '1.0.0',
    description:
      'Stages changes in a git repository (`git add`). Pathspecs from options, then `meta.gitPaths`, then `git add -A`. Sets `gitStaged` in envelope meta.',
    args: [
      itemArg({
        required: false,
        description: 'input is passed through unchanged; the tool operates on the repository',
      }),
      metaArg({
        name: 'gitPaths',
        type: 'string | string[]',
        description: 'pathspecs to stage when the tool option carries none',
      }),
      metaArg({
        name: 'gitStaged',
        type: 'number',
        description: 'written: number of staged files',
      }),
    ],
    annotations: [
      tool('TL258', {
        name: 'git-stage',
        description: 'Stages repository changes, scoped by pathspecs when given.',
        refs: [],
      }),
      category(['git']),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
        'git-stage',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })
}

/** Stage payload: the verified repository. */
interface GitResetVerified {
  env: Exchange<string>
  repoRoot: string
}

/**
 * Creates a `git-reset` tool (TL259). Runs `git reset` with a configurable mode and ref.
 *
 * Never resets outside a git repository: the repo root resolves from options to
 * `ctx.run.global.project.root` to `process.cwd()`, and the call throws when it is not
 * inside a git repo. Sets `gitReset` (the mode) in the envelope meta on success.
 * Items pass through unchanged.
 */
export function createGitReset(options: GitResetOptions = {}): Tool<string, string> {
  const mode = options.mode ?? 'mixed'
  const ref = options.ref ?? 'HEAD'
  const stages: [
    Stage<Exchange<string>, GitResetVerified, ToolContext>,
    Stage<GitResetVerified, GitResetVerified, ToolContext>,
    Stage<GitResetVerified, Exchange<string>, ToolContext>,
  ] = [
    defineStage<Exchange<string>, GitResetVerified, ToolContext>('verify', async (env, ctx) => {
      const repoRoot = resolveRepoRoot(ctx, options)
      await assertGitRepo(repoRoot)
      return { env, repoRoot }
    }),
    defineStage<GitResetVerified, GitResetVerified, ToolContext>('reset', async (s, ctx) => {
      const args = ['reset', `--${mode}`, ref]
      if (options.pathspecs && options.pathspecs.length > 0) args.push('--', ...options.pathspecs)
      ctx.run.logger.info(`[git-reset] git ${args.join(' ')} in ${s.repoRoot}`)
      const res = await execGit(s.repoRoot, args)
      if (res.exitCode !== 0) throw gitFailure('reset', res.stderr)
      return s
    }),
    defineStage<GitResetVerified, Exchange<string>, ToolContext>('record', (s) =>
      withMeta(s.env, { gitReset: mode }),
    ),
  ]
  return defineTool<string, string>({
    name: 'git-reset',
    version: '1.0.0',
    description:
      'Runs `git reset` (default `--mixed HEAD`). Resolves the repo root from options, project root, or cwd; throws outside a git repo. Sets `gitReset` in envelope meta.',
    args: [
      itemArg({
        required: false,
        description: 'input is passed through unchanged; the tool operates on the repository',
      }),
      metaArg({
        name: 'gitReset',
        type: 'string',
        description: 'written: reset mode (`soft` | `mixed` | `hard`)',
      }),
    ],
    annotations: [
      tool('TL259', {
        name: 'git-reset',
        description:
          'Resets the repository (soft/mixed/hard) to a ref, optionally pathspec-scoped.',
        refs: [],
      }),
      category(['git']),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
        'git-reset',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })
}

/** Stage payload: the verified repository and the pathspecs to stage. */
interface GitCommitVerified {
  env: Exchange<string>
  repoRoot: string
  pathspecs: string[] | undefined
}

/** Stage payload after `status`: whether the working tree has anything to commit. */
type GitCommitStatus =
  | (GitCommitVerified & { nothingToCommit: true })
  | (GitCommitVerified & { nothingToCommit: false })

/** Stage payload after `message`: the resolved commit message, or the nothing-to-commit marker. */
type GitCommitReady =
  | (GitCommitVerified & { nothingToCommit: true })
  | (GitCommitVerified & { nothingToCommit: false; message: string })

/** Stage payload after `commit`: the committed hash (or `null` when nothing was committed). */
type GitCommitCommitted =
  | (GitCommitVerified & { nothingToCommit: true; commit: null })
  | (GitCommitVerified & { nothingToCommit: false; message: string; commit: string | null })

/**
 * Creates a `git-commit` tool (TL260). Stages (unless `stage: false`) and commits.
 *
 * Message resolution: options.message → `meta.commitMessage`/`meta.message` → generated
 * `mt(<pipelineId>): <n> envelopes`. After a successful commit sets `commit` (short hash)
 * and `commitMessage` in the envelope meta; when there is nothing to commit sets
 * `commit: null` (no-op, not an error). Throws with the git stderr on failure.
 * Items pass through unchanged.
 */
export function createGitCommit(options: GitCommitOptions = {}): Tool<string, string> {
  let envelopeCount = 0
  const stages: [
    Stage<Exchange<string>, GitCommitVerified, ToolContext>,
    Stage<GitCommitVerified, GitCommitVerified, ToolContext>,
    Stage<GitCommitVerified, GitCommitStatus, ToolContext>,
    Stage<GitCommitStatus, GitCommitReady, ToolContext>,
    Stage<GitCommitReady, GitCommitCommitted, ToolContext>,
    Stage<GitCommitCommitted, Exchange<string>, ToolContext>,
  ] = [
    defineStage<Exchange<string>, GitCommitVerified, ToolContext>('verify', async (env, ctx) => {
      envelopeCount += 1
      const repoRoot = resolveRepoRoot(ctx, options)
      await assertGitRepo(repoRoot)
      return { env, repoRoot, pathspecs: options.pathspecs ?? pathspecsFromMeta(env.meta) }
    }),
    defineStage<GitCommitVerified, GitCommitVerified, ToolContext>('stage', async (s) => {
      if (options.stage === false) return s
      const add = s.pathspecs
        ? await execGit(s.repoRoot, ['add', '--', ...s.pathspecs])
        : await execGit(s.repoRoot, ['add', '-A'])
      if (add.exitCode !== 0) throw gitFailure('add', add.stderr)
      return s
    }),
    defineStage<GitCommitVerified, GitCommitStatus, ToolContext>('status', async (s, ctx) => {
      const statusArgs = s.pathspecs
        ? ['status', '--porcelain', '--', ...s.pathspecs]
        : ['status', '--porcelain']
      const status = await execGit(s.repoRoot, statusArgs)
      if (status.exitCode !== 0) throw gitFailure('status', status.stderr)
      if (status.stdout.trim() === '') {
        ctx.run.logger.info('[git-commit] nothing to commit')
        return { ...s, nothingToCommit: true }
      }
      return { ...s, nothingToCommit: false }
    }),
    defineStage<GitCommitStatus, GitCommitReady, ToolContext>('message', (s, ctx) => {
      if (s.nothingToCommit) return s
      const metaMessage = s.env.meta.commitMessage ?? s.env.meta.message
      const message =
        options.message ??
        (typeof metaMessage === 'string' ? metaMessage : undefined) ??
        `mt(${ctx.run.pipelineId ?? 'pipeline'}): ${envelopeCount} envelopes`
      return { ...s, message }
    }),
    defineStage<GitCommitReady, GitCommitCommitted, ToolContext>('commit', async (s, ctx) => {
      if (s.nothingToCommit) return { ...s, commit: null }
      ctx.run.logger.info(`[git-commit] committing in ${s.repoRoot}: ${s.message}`)
      const commitArgs = ['commit', '-m', s.message]
      if (s.pathspecs && options.stage === false) commitArgs.push('--', ...s.pathspecs)
      const commit = await execGit(s.repoRoot, commitArgs)
      if (commit.exitCode !== 0) throw gitFailure('commit', commit.stderr)
      const rev = await execGit(s.repoRoot, ['rev-parse', '--short', 'HEAD'])
      const hash = rev.exitCode === 0 ? rev.stdout.trim() : null
      return { ...s, commit: hash }
    }),
    defineStage<GitCommitCommitted, Exchange<string>, ToolContext>('record', (s) =>
      s.nothingToCommit
        ? withMeta(s.env, { commit: null })
        : withMeta(s.env, { commit: s.commit, commitMessage: s.message }),
    ),
  ]

  return defineTool<string, string>({
    name: 'git-commit',
    version: '1.0.0',
    description:
      'Stages (pathspec-scoped) and commits. Message from options, `meta.commitMessage`, or generated `mt(<pipelineId>): <n> envelopes`. Sets `commit` (short hash) and `commitMessage` in envelope meta; `commit: null` when nothing to commit.',
    args: [
      itemArg({
        required: false,
        description: 'input is passed through unchanged; the tool operates on the repository',
      }),
      metaArg({
        name: 'gitPaths',
        type: 'string | string[]',
        description: 'pathspecs to stage when the tool option carries none',
      }),
      metaArg({
        name: 'commitMessage',
        type: 'string',
        description: 'commit message when the tool option carries none',
      }),
      metaArg({
        name: 'message',
        type: 'string',
        description: 'legacy commit message fallback',
      }),
      metaArg({
        name: 'commit',
        type: 'string | null',
        description: 'written: short commit hash, `null` when there was nothing to commit',
      }),
      metaArg({
        name: 'commitMessage',
        type: 'string',
        description: 'written: the commit message that was used',
      }),
    ],
    annotations: [
      tool('TL260', {
        name: 'git-commit',
        description: 'Stages and commits repository changes with a resolved commit message.',
        refs: [],
      }),
      category(['git']),
    ],
    async invoke(env: Exchange<string>, ctx: ToolContext): Promise<Exchange<string>> {
      const chain = toolStageChain<Exchange<string>, Exchange<string>, ToolContext>(
        'git-commit',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
    },
  })
}

/** Default `git-stage` tool: stages everything (`git add -A`) in the resolved repo root. */
export const gitStage = createGitStage()

/** Default `git-reset` tool: `git reset --mixed HEAD` in the resolved repo root. */
export const gitReset = createGitReset()

/** Default `git-commit` tool: stages and commits with a resolved or generated message. */
export const gitCommit = createGitCommit()
