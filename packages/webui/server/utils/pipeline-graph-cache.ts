import { createHash } from 'node:crypto'
import { readFile, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  atomicWriteFile,
  buildExplanation,
  buildPipelineGraph,
  createExplainContext,
  formatLogLine,
  importPipelineModule,
  isPipeline,
  isProcess,
  readMtConfig,
} from '@mt/core'
import type { MtConfig, PipelineGraph } from '@mt/core'
import { DISK_MAX_BYTES, DISK_MAX_FILES, DISK_VERSION, MODULE_CACHE_MAX } from '../constants.js'
import { withProjectRootEnv } from './project-root-env.js'

/** Bump when the on-disk shape or the explained graph shape changes. */

// constants-allow: value derived from runtime/module state
const DISK_DIR = join('.mt', 'cache', 'graph')

interface Fingerprint {
  pipelineMtimeMs: number
  pipelineSize: number
  /**
   * Hash of the graph-relevant config only. A UI settings write (mode, split, sidebar panel)
   * touches `mt.json` but cannot change a graph; hashing the raw mtime made every such write
   * invalidate the cache and re-import the module (seconds per request).
   */
  configHash: string
  /** `sha256(declared|mtime|size|configHash)`; also the disk file name and the ETag. */
  hash: string
}

interface CacheEntry {
  fingerprint: Fingerprint
  graphs: PipelineGraph[]
  builtAt: number
}

/** On-disk wrapper; the fingerprint fields are re-validated against the live file. */
interface DiskEntry {
  version?: unknown
  declared?: unknown
  builtAt?: unknown
  pipelineMtimeMs?: unknown
  pipelineSize?: unknown
  configHash?: unknown
  graphs?: unknown
}

export interface PipelineGraphOptions {
  projectRoot: string
  declared: string
  path: string
  /**
   * Serve the last good graphs immediately when the source changed and rebuild in the
   * background. A cold key (nothing cached yet) always blocks on the first build.
   */
  backgroundRevalidate?: boolean
}

export interface PipelineGraphResult {
  graphs: PipelineGraph[]
  /** Strong validator; stable for one source fingerprint. */
  etag: string
  builtAt: number
  /** True when these graphs are older than the source on disk (background rebuild pending). */
  stale: boolean
  cache: 'memory' | 'disk' | 'built'
}

/**
 * In-memory graph per pipeline in a declared runnable, keyed by project + declared path.
 * Entries are validated against `mtimeMs` + size of the pipeline file and `mt.json`.
 */
const cache = new Map<string, CacheEntry>()
/** In-flight builds, so two simultaneous requests import the module once. */
const inFlight = new Map<string, { fingerprint: string; promise: Promise<CacheEntry> }>()
/**
 * Imported pipeline modules keyed by `path\0mtime\0size`. The dev `tsx` loader re-transforms and
 * re-resolves the module on every `tsImport` call (~2 s), so a rebuild for the same file version
 * must reuse the namespace instead of importing it again per export.
 */
const moduleCache = new Map<string, Promise<Record<string, unknown>>>()

/** Request generation per key: a slower older build must not overwrite a newer result. */
const latestBuild = new Map<string, number>()
let buildCounter = 0

/**
 * Build (or reuse) the graphs for *every* pipeline in `declared`.
 *
 * Every exported runnable contributes its graphs: the default (or legacy `pipeline`) export
 * first, then the remaining keys alphabetically. A plain pipeline yields one graph; a
 * `defineProcess([...])` yields one graph per process child, in declaration order. Duplicate
 * pipelines (the same instance under two export names, or process children also exported
 * directly) appear once, so the UI can offer a stable selector.
 *
 * Cold-start fast path: a previously built result is read from
 * `<projectRoot>/.mt/cache/graph/<fingerprint>.json` before the module is imported, so a fresh
 * server process answers without touching the pipeline module.
 */
export async function pipelineGraphsFor(args: PipelineGraphOptions): Promise<PipelineGraph[]> {
  const result = await pipelineGraphResultFor(args)
  return result.graphs
}

/** Same as {@link pipelineGraphsFor}, plus the cache/ETag metadata the graph route needs. */
export async function pipelineGraphResultFor(
  args: PipelineGraphOptions,
): Promise<PipelineGraphResult> {
  const started = Date.now()
  const key = `${args.projectRoot}\0${args.declared}`
  const fingerprint = await fingerprintFor(args)
  const memory = cache.get(key)

  if (memory && memory.fingerprint.hash === fingerprint.hash) {
    logMetric(args.declared, 'memory', started, false)
    return toResult(memory, false, 'memory')
  }

  const disk = await readDiskEntry(args, fingerprint)
  if (disk) {
    cache.set(key, disk)
    logMetric(args.declared, 'disk', started, false)
    return toResult(disk, false, 'disk')
  }

  const pending = inFlight.get(key)
  if (pending) {
    if (pending.fingerprint === fingerprint.hash) {
      // A rebuild is already running — wait for it instead of starting a second import.
      const entry = await pending.promise
      logMetric(args.declared, 'built', started, false)
      return toResult(entry, false, 'built')
    }
    // An older source is still building; let it settle, then rebuild for the current file.
    await pending.promise.catch(() => undefined)
    const settled = cache.get(key)
    if (settled && settled.fingerprint.hash === fingerprint.hash) {
      logMetric(args.declared, 'memory', started, false)
      return toResult(settled, false, 'memory')
    }
  }

  if (memory && args.backgroundRevalidate) {
    // Fire-and-forget: the caller gets the stale graphs, the next request gets the rebuild.
    void startBuild(key, args, fingerprint).catch(() => undefined)
    logMetric(args.declared, 'memory', started, true)
    return toResult(memory, true, 'memory')
  }

  const entry = await startBuild(key, args, fingerprint)
  logMetric(args.declared, 'built', started, false)
  return toResult(entry, false, 'built')
}

/**
 * First graph of `declared`. Kept for callers/tests that only need the leading pipeline; the
 * graph route uses {@link pipelineGraphsFor} so process pipelines are not lost.
 */
export async function pipelineGraphFor(args: {
  projectRoot: string
  declared: string
  path: string
}): Promise<PipelineGraph> {
  const graphs = await pipelineGraphsFor(args)
  const first = graphs[0]
  if (!first) throw new Error(`Pipeline '${args.declared}' has no steps to graph`)
  return first
}

/** Drop every in-memory entry. Tests use this to simulate a fresh server process. */
export function clearPipelineGraphCache(): void {
  cache.clear()
  inFlight.clear()
  latestBuild.clear()
}

async function fingerprintFor(args: PipelineGraphOptions): Promise<Fingerprint> {
  const pipelineStat = await stat(args.path)
  const config = await readMtConfig(args.projectRoot)
  const configHash = createHash('sha256').update(graphConfigKey(config), 'utf8').digest('hex')
  const hash = createHash('sha256')
    .update(`${args.declared}|${pipelineStat.mtimeMs}|${pipelineStat.size}|${configHash}`, 'utf8')
    .digest('hex')
  return {
    pipelineMtimeMs: pipelineStat.mtimeMs,
    pipelineSize: pipelineStat.size,
    configHash,
    hash,
  }
}

/**
 * Config values that can change the explained graph: URI aliases (`settings.uris`/`uris`),
 * project filters (bound before the module loads) and `defaults` (copied onto step policies).
 * `settings.ui` is written by the Studio on every layout change and is deliberately ignored.
 */
function graphConfigKey(config: Partial<MtConfig>): string {
  const settings = (config.settings ?? {}) as Record<string, unknown>
  const { ui: _ui, ...graphSettings } = settings
  return JSON.stringify({
    uris: config.uris ?? null,
    filters: (config as { filters?: unknown }).filters ?? null,
    defaults: config.defaults ?? null,
    settings: graphSettings,
  })
}

function toResult(
  entry: CacheEntry,
  stale: boolean,
  source: PipelineGraphResult['cache'],
): PipelineGraphResult {
  return {
    graphs: entry.graphs,
    etag: `"${entry.fingerprint.hash}"`,
    builtAt: entry.builtAt,
    stale,
    cache: source,
  }
}

/** Start (or join) a build for `fingerprint`; the caller decides whether to await it. */
function startBuild(
  key: string,
  args: PipelineGraphOptions,
  fingerprint: Fingerprint,
): Promise<CacheEntry> {
  const existing = inFlight.get(key)
  if (existing && existing.fingerprint === fingerprint.hash) return existing.promise

  const id = ++buildCounter
  latestBuild.set(key, id)
  const promise = (async () => {
    const entry = await buildEntry(args, fingerprint)
    if (latestBuild.get(key) === id) {
      cache.set(key, entry)
      await writeDiskEntry(args, fingerprint, entry)
    }
    return entry
  })()
  const tracked = promise.finally(() => {
    if (inFlight.get(key)?.fingerprint === fingerprint.hash) inFlight.delete(key)
  })
  inFlight.set(key, { fingerprint: fingerprint.hash, promise: tracked })
  return tracked
}

async function buildEntry(
  args: PipelineGraphOptions,
  fingerprint: Fingerprint,
): Promise<CacheEntry> {
  const { projectRoot, declared } = args
  const mod = await importModule(args, fingerprint)
  const graphs: PipelineGraph[] = []
  const seen = new Set<string>()
  // One memo for every export: a ladder reuses the same stage pipelines across parents.
  const explainContext = createExplainContext()
  let firstError: unknown

  for (const exportName of runnableExportKeys(mod)) {
    try {
      const explanation = await buildExplanation(declared, exportName, projectRoot, {
        module: mod,
        explainContext,
      })
      for (const pipeline of explanation.runnable.pipelines) {
        if (seen.has(pipeline.id)) continue
        seen.add(pipeline.id)
        graphs.push(buildPipelineGraph(pipeline))
      }
    } catch (error) {
      // A broken named export must not hide the runnables that do load.
      firstError ??= error
    }
  }

  if (graphs.length === 0) {
    if (firstError !== undefined) throw firstError
    throw new Error(`Pipeline '${declared}' has no steps to graph`)
  }
  return { fingerprint, graphs, builtAt: Date.now() }
}

/**
 * Import one module per (path, mtime, size) and share it with every explanation of the same
 * build. The cache-busting key still makes an edited file re-import; an unchanged file never
 * crosses the `tsx` loader again.
 */
function importModule(
  args: PipelineGraphOptions,
  fingerprint: Fingerprint,
): Promise<Record<string, unknown>> {
  // The module's top-level code may read mt.json (LLM choices, filters), so a graph-relevant
  // config change re-imports as well.
  const key = `${args.path}\0${fingerprint.pipelineMtimeMs}\0${fingerprint.pipelineSize}\0${fingerprint.configHash}`
  const cached = moduleCache.get(key)
  if (cached) return cached
  // Node's ESM cache would otherwise return the previous version of an edited module.
  // Top-level code in the module may read mt.json through a project-root helper that honours
  // MT_PROJECT_ROOT; pin it while importing, since the server's cwd is not the served project.
  const promise = withProjectRootEnv(args.projectRoot, () =>
    importPipelineModule(args.path, {
      cacheBust: String(fingerprint.pipelineMtimeMs),
    }),
  )
  moduleCache.set(key, promise)
  if (moduleCache.size > MODULE_CACHE_MAX) {
    const oldest = moduleCache.keys().next().value
    if (oldest !== undefined) moduleCache.delete(oldest)
  }
  promise.catch(() => moduleCache.delete(key))
  return promise
}

/** Read a validated disk entry. Any cache problem is a miss, never a request failure. */
async function readDiskEntry(
  args: PipelineGraphOptions,
  fingerprint: Fingerprint,
): Promise<CacheEntry | undefined> {
  const file = diskPathFor(args, fingerprint)
  try {
    const info = await stat(file)
    if (info.size > DISK_MAX_BYTES) return undefined
    const raw = JSON.parse(await readFile(file, 'utf8')) as DiskEntry
    if (raw?.version !== DISK_VERSION) return undefined
    if (raw.declared !== args.declared) return undefined
    if (raw.pipelineMtimeMs !== fingerprint.pipelineMtimeMs) return undefined
    if (raw.pipelineSize !== fingerprint.pipelineSize) return undefined
    if (raw.configHash !== fingerprint.configHash) return undefined
    if (!Array.isArray(raw.graphs) || raw.graphs.length === 0) return undefined
    return {
      fingerprint,
      graphs: raw.graphs as PipelineGraph[],
      builtAt: typeof raw.builtAt === 'number' ? raw.builtAt : info.mtimeMs,
    }
  } catch {
    return undefined
  }
}

/** Persist a freshly built entry and prune the directory. Best effort only. */
async function writeDiskEntry(
  args: PipelineGraphOptions,
  fingerprint: Fingerprint,
  entry: CacheEntry,
): Promise<void> {
  const file = diskPathFor(args, fingerprint)
  try {
    const text = JSON.stringify({
      version: DISK_VERSION,
      declared: args.declared,
      builtAt: entry.builtAt,
      pipelineMtimeMs: fingerprint.pipelineMtimeMs,
      pipelineSize: fingerprint.pipelineSize,
      configHash: fingerprint.configHash,
      graphs: entry.graphs,
    })
    if (Buffer.byteLength(text, 'utf8') > DISK_MAX_BYTES) return
    await atomicWriteFile(file, text, { createParent: true })
    await pruneDiskEntries(args.projectRoot)
  } catch {
    // A read-only project or a race with another process must not fail the graph response.
  }
}

function diskPathFor(args: PipelineGraphOptions, fingerprint: Fingerprint): string {
  return join(args.projectRoot, DISK_DIR, `${fingerprint.hash}.json`)
}

/** Keep the newest {@link DISK_MAX_FILES} entries; ignore anything else in the directory. */
async function pruneDiskEntries(projectRoot: string): Promise<void> {
  const dir = join(projectRoot, DISK_DIR)
  try {
    const names = (await readdir(dir)).filter((name) => name.endsWith('.json'))
    if (names.length <= DISK_MAX_FILES) return
    const entries = await Promise.all(
      names.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => undefined)
        return { name, mtimeMs: info?.mtimeMs ?? 0 }
      }),
    )
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of entries.slice(0, entries.length - DISK_MAX_FILES)) {
      await rm(join(dir, entry.name), { force: true })
    }
  } catch {
    // Missing directory / permission problems: nothing to prune.
  }
}

/** One debug line per request, only when `MT_DEBUG` is set; never on the hot path otherwise. */
function logMetric(declared: string, source: string, startedAt: number, stale: boolean): void {
  if (!process.env.MT_DEBUG) return
  process.stderr.write(
    `${formatLogLine('debug', 'pipeline graph cache', {
      declared,
      source,
      ms: Date.now() - startedAt,
      stale,
    })}\n`,
  )
}

/** Exported pipeline/process keys: primary export first, then the rest alphabetically. */
function runnableExportKeys(mod: Record<string, unknown>): string[] {
  const primaryKey = 'default' in mod ? 'default' : 'pipeline' in mod ? 'pipeline' : undefined
  const keys = Object.keys(mod).filter((key) => isPipeline(mod[key]) || isProcess(mod[key]))
  return [
    ...(primaryKey !== undefined && keys.includes(primaryKey) ? [primaryKey] : []),
    ...keys.filter((key) => key !== primaryKey).sort(),
  ]
}
