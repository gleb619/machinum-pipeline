export { RunStateMachine } from './state-machine.js'
export { Runner } from './runner.js'
export {
  RunLockError,
  acquireRunLock,
  getProcessStartTime,
  isProcessAliveAndMatching,
} from './run-lock.js'
export type { RunLockData, RunLockOptions, RunLockHandle } from './run-lock.js'
export { Cache } from './cache.js'
export type { CacheOptions, CacheEntry } from '../types.js'
export { writeDeadLetter } from './dead-letter.js'
export { autoCommit, execGit } from './git.js'
export {
  createWorktree,
  removeWorktree,
  mergeWorktreeToMain,
  getRepoRoot,
} from './git-worktree.js'
export type { MergeWorktreeOptions, MergeWorktreeResult } from '../types.js'
export {
  createRootCheckpoint,
  findNode,
  findFirstNonDone,
  addChild,
  markDone,
  markFailed,
  markInProgress,
  isAllDone,
  countByState,
  serializeTree,
  deserializeTree,
  walkTree,
} from './checkpoint.js'
