import type { Dirent } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_MT_CONFIG, pathExists, readMtConfig } from '@mt/core'
import { defineEventHandler } from 'h3'
import { sendJsonError } from '../../utils/declared-pipeline.js'
import { serveRootOf } from '../../utils/sync-root.js'

/**
 * `GET /api/info` — the document behind `mt info`, rendered without the CLI.
 *
 * Same shape and safety rules: effective `mt.json` (imports merged) with credential-looking
 * values masked, `.mt` state sizes and top-level entries, run summary plus recent runs, secrets
 * paths/presence (never contents) and the runtime. A malformed config is a 500, not a blank page.
 */

const MASKED = '***'
const RECENT_RUNS = 10

type Plain = Record<string, unknown>

interface SizeEntry {
  name: string
  type: 'dir' | 'file'
  bytes: number
  mb: number
  files: number
}

interface RunEntry {
  runId: string
  pipelineId: string
  state: string
  startedAt: string
  updatedAt: string
  durationMs: number
}

export default defineEventHandler(async (event) => {
  try {
    const root = serveRootOf(event)
    const configPath = join(root, 'mt.json')
    const configExists = await pathExists(configPath)

    let rawConfig: unknown
    try {
      rawConfig = await readMtConfig(root)
    } catch {
      throw new Error(`Cannot read project config ${configPath}: invalid or unreadable mt.json`)
    }

    const config = isPlainObject(rawConfig) ? (rawConfig as Plain) : {}
    const merged = deepMerge(DEFAULT_MT_CONFIG, config)
    const effective = isPlainObject(merged) ? (merged as Plain) : {}
    const maskedConfig = maskSecrets(effective) as Plain
    const project = isPlainObject(maskedConfig.project) ? maskedConfig.project : {}
    const name =
      typeof project.name === 'string' && project.name !== ''
        ? project.name
        : DEFAULT_MT_CONFIG.project.name

    const stateRoot = join(root, '.mt')
    const stateExists = await pathExists(stateRoot)
    const measured = stateExists
      ? await measurePath(stateRoot)
      : { exists: false, type: 'file' as const, bytes: 0, files: 0 }
    const entries = stateExists ? await topLevelEntries(stateRoot) : []
    const warnings: string[] = []
    const runs = await scanRuns(join(stateRoot, 'runs'), warnings)
    const byState: Record<string, number> = {}
    for (const run of runs) byState[run.state] = (byState[run.state] ?? 0) + 1
    const latest = runs[0]
      ? {
          runId: runs[0].runId,
          pipelineId: runs[0].pipelineId,
          state: runs[0].state,
          startedAt: runs[0].startedAt,
        }
      : null

    const secrets = isPlainObject(effective.secrets) ? effective.secrets : {}
    const envFile =
      typeof secrets.envFile === 'string' ? secrets.envFile : DEFAULT_MT_CONFIG.secrets.envFile
    const envFilePath = join(root, envFile)
    const vaultFile = join(stateRoot, 'vault.json')
    const projectKey = join(stateRoot, 'master.key')
    const userKey = join(
      process.env.MT_HOME || join(process.env.HOME || homedir(), '.mt'),
      'master.key',
    )
    const [envFilePresent, vaultPresent, projectKeyPresent, userKeyPresent] = await Promise.all([
      pathExists(envFilePath),
      pathExists(vaultFile),
      pathExists(projectKey),
      pathExists(userKey),
    ])

    return {
      schemaVersion: 1,
      project: {
        name,
        root,
        configPath,
        configExists,
        imports: await declaredImports(configPath),
      },
      config: maskedConfig,
      state: {
        root: stateRoot,
        exists: stateExists,
        totalBytes: measured.bytes,
        totalMb: toMb(measured.bytes),
        entries,
        runs: {
          total: runs.length,
          byState,
          latest,
        },
        runList: runs.slice(0, RECENT_RUNS),
      },
      secrets: {
        envFile,
        envFilePresent,
        vaultFile,
        vaultPresent,
        masterKey: projectKeyPresent ? 'project' : userKeyPresent ? 'user' : 'default',
      },
      runtime: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
      },
      warnings,
    }
  } catch (error) {
    return sendJsonError(event, error)
  }
})

async function declaredImports(configPath: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath, 'utf-8'))
    if (!isPlainObject(parsed) || !Array.isArray(parsed.imports)) return []
    return parsed.imports.filter((entry): entry is string => typeof entry === 'string')
  } catch {
    return []
  }
}

async function measurePath(target: string): Promise<{
  exists: boolean
  type: 'dir' | 'file'
  bytes: number
  files: number
}> {
  let info: Awaited<ReturnType<typeof lstat>>
  try {
    info = await lstat(target)
  } catch {
    return { exists: false, type: 'file', bytes: 0, files: 0 }
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    return { exists: true, type: 'file', bytes: info.size, files: 1 }
  }
  let bytes = 0
  let files = 0
  try {
    for (const entry of await readdir(target, { withFileTypes: true })) {
      const child = join(target, entry.name)
      if (entry.isDirectory()) {
        const nested = await measurePath(child)
        bytes += nested.bytes
        files += nested.files
      } else {
        try {
          bytes += (await lstat(child)).size
          files++
        } catch {
          // Vanished between readdir and lstat; skip it.
        }
      }
    }
  } catch {
    // Unreadable directory: report what was measured so far.
  }
  return { exists: true, type: 'dir', bytes, files }
}

async function topLevelEntries(stateRoot: string): Promise<SizeEntry[]> {
  let names: string[]
  try {
    names = (await readdir(stateRoot)).sort()
  } catch {
    return []
  }
  const entries: SizeEntry[] = []
  for (const name of names) {
    const measured = await measurePath(join(stateRoot, name))
    if (!measured.exists) continue
    entries.push({
      name,
      type: measured.type,
      bytes: measured.bytes,
      mb: toMb(measured.bytes),
      files: measured.files,
    })
  }
  return entries
}

async function scanRuns(runsRoot: string, warnings: string[]): Promise<RunEntry[]> {
  let dirents: Dirent[]
  try {
    dirents = await readdir(runsRoot, { withFileTypes: true })
  } catch {
    return []
  }
  const runs: RunEntry[] = []
  for (const entry of dirents) {
    if (!entry.isDirectory()) continue
    try {
      const parsed: unknown = JSON.parse(
        await readFile(join(runsRoot, entry.name, 'state.json'), 'utf-8'),
      )
      if (!isPlainObject(parsed)) throw new Error('state.json is not an object')
      runs.push(runEntryOf(entry.name, parsed))
    } catch {
      warnings.push(`Skipping run ${entry.name}: invalid or unreadable state.json`)
    }
  }
  runs.sort((a, b) => timeOf(b) - timeOf(a) || a.runId.localeCompare(b.runId))
  return runs
}

function runEntryOf(runId: string, state: Plain): RunEntry {
  const startedAt =
    typeof state.startedAt === 'string' ? state.startedAt : new Date(0).toISOString()
  const updatedAt = typeof state.updatedAt === 'string' ? state.updatedAt : startedAt
  const runState = typeof state.state === 'string' ? state.state : 'pending'
  const start = Date.parse(startedAt)
  const end = runState === 'running' ? Date.now() : Date.parse(updatedAt)
  return {
    runId,
    pipelineId: typeof state.pipelineId === 'string' ? state.pipelineId : 'unknown',
    state: runState,
    startedAt,
    updatedAt,
    durationMs: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0,
  }
}

function timeOf(run: RunEntry): number {
  const started = Date.parse(run.startedAt)
  return Number.isFinite(started) ? started : Date.parse(run.updatedAt) || 0
}

const SECRET_KEY =
  /(?:^|_)(api_?keys?|tokens?|secrets?|passwords?|passwd|credentials?|private_key|auth|authorization|bearer|access_key|client_secret|(?:[a-z0-9]+_)*keys?)(?:_|$)/i

function isCredentialKey(key: string): boolean {
  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[.-]/g, '_')
    .toLowerCase()
  return normalized !== 'secrets' && SECRET_KEY.test(normalized)
}

/** Recursively replace credential-looking config values; `secrets.envFile` stays readable. */
function maskSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => maskSecrets(entry))
  if (!isPlainObject(value)) return value
  const out: Plain = {}
  for (const [key, child] of Object.entries(value)) {
    if (key.toLowerCase() === 'secrets' && isPlainObject(child)) {
      out[key] = Object.fromEntries(
        Object.entries(child).map(([name, item]) => [
          name,
          name.toLowerCase() === 'envfile' ? item : MASKED,
        ]),
      )
    } else {
      out[key] = isCredentialKey(key) ? MASKED : maskSecrets(child)
    }
  }
  return out
}

function deepMerge(base: unknown, over: unknown): unknown {
  if (isPlainObject(base) && isPlainObject(over)) {
    const out: Plain = {}
    for (const [key, value] of Object.entries(base)) out[key] = clone(value)
    for (const [key, value] of Object.entries(over)) {
      const current = out[key]
      out[key] =
        isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : clone(value)
    }
    return out
  }
  return clone(over)
}

function clone(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => clone(entry))
  if (isPlainObject(value)) {
    const out: Plain = {}
    for (const [key, entry] of Object.entries(value)) out[key] = clone(entry)
    return out
  }
  return value
}

function isPlainObject(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(3))
}
