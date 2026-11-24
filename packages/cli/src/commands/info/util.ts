import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MT_CONFIG } from '@mt/core'

export function projectNameOf(config: Record<string, unknown>, projectRoot: string): string {
  const project = config.project
  if (isPlainObject(project) && typeof project.name === 'string' && project.name !== '') {
    return project.name
  }
  return DEFAULT_MT_CONFIG.project.name || projectRoot
}

export function deepMerge(base: unknown, over: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(over)) {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(base)) out[key] = cloneValue(value)
    for (const [key, value] of Object.entries(over)) {
      const current = out[key]
      out[key] =
        isPlainObject(current) && isPlainObject(value)
          ? deepMerge(current, value)
          : cloneValue(value)
    }
    return out
  }
  return cloneValue(over)
}

export function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry))
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) out[key] = cloneValue(entry)
    return out
  }
  return value
}

export async function pathIsFile(path: string): Promise<boolean> {
  if (path.trim() === '') return false
  try {
    const stats = await stat(path)
    return stats.isFile()
  } catch {
    return false
  }
}

export function mtHome(): string {
  return process.env.MT_HOME || join(process.env.HOME || homedir(), '.mt')
}

export function timestampOf(value: string): number {
  return Date.parse(value)
}

export function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(3))
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isNotFound(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Keep the useful location but drop the parser's input excerpt: a malformed
 * `mt.local.json` can contain credentials and Node echoes the offending line.
 */
export function safeConfigError(error: unknown): string {
  const message = errorMessage(error)
  const position = message.match(/at position \d+/)?.[0]
  if (/invalid mt\.json/i.test(message)) return `invalid JSON${position ? ` (${position})` : ''}`
  if (/cannot read|ENOENT|EACCES|EPERM/i.test(message)) return 'cannot read file'
  return 'invalid config'
}
