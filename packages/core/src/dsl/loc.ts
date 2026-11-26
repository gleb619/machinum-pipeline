import { fileURLToPath } from 'node:url'
import type { StepLoc } from '../types.js'

/**
 * Frames that describe the DSL plumbing rather than the user's pipeline module: the whole
 * `packages/core/src/dsl` directory (including this file) and runtime internals. Everything
 * else is a user frame — the `.from()` / `.use()` / `.to()` call site we want.
 */
const INTERNAL_FRAME =
  /[\\/]core[\\/](?:src|dist)[\\/]dsl(?:[\\/]|\.ts$)|^node:|^internal[\\/]|[\\/]node_modules[\\/]/

/**
 * `at fn (path:line:column)` and `at path:line:column` — the function-name part is optional
 * and may contain spaces, the path is greedy so Windows drive colons and spaces survive.
 */
const FRAME = /^\s*at\s+(?:(?:async\s+)?[^(]*?\s+\()?(.+):(\d+):(\d+)\)?\s*$/

/**
 * Capture the first user frame of the current call stack as a {@link StepLoc}.
 *
 * Called synchronously from every DSL builder method that appends a step (once per step, at
 * pipeline-module load), so the cost is a single `new Error().stack` capture plus a few
 * regex tests. Returns `undefined` when no usable frame can be parsed (e.g. a runtime whose
 * stack is unavailable or entirely filtered out).
 */
export function callerLoc(): StepLoc | undefined {
  const stack = new Error().stack
  if (!stack) return undefined

  for (const line of stack.split('\n')) {
    const match = FRAME.exec(line)
    if (!match) continue
    const rawFile = match[1]
    if (!rawFile) continue
    const file = toFilePath(rawFile)
    if (isInternal(file)) continue
    const lineNo = Number.parseInt(match[2] ?? '', 10)
    if (!Number.isFinite(lineNo) || lineNo <= 0) continue
    const columnNo = Number.parseInt(match[3] ?? '', 10)
    return {
      file,
      line: lineNo,
      ...(Number.isFinite(columnNo) && columnNo > 0 ? { column: columnNo } : {}),
    }
  }
  return undefined
}

/** Normalize `file://` stack URLs to filesystem paths; leave plain paths untouched. */
function toFilePath(raw: string): string {
  if (!raw.startsWith('file://')) return raw
  try {
    return fileURLToPath(raw)
  } catch {
    return raw
  }
}

function isInternal(file: string): boolean {
  return INTERNAL_FRAME.test(file) || file === '<anonymous>' || file === 'eval'
}
