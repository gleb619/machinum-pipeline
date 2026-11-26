import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineEventHandler, getRequestHeader, setHeader, setResponseStatus } from 'h3'
import { sendJsonError } from '../../../utils/declared-pipeline.js'

/**
 * `GET /api/editor/typings` → the real `@mt/<pkg>` declaration files for the Monaco editor.
 *
 * The studio used to type pipeline sources from a hand-written ambient stub that drifted from the
 * DSL (it invented `definePipeline(name?: string)` and knew nothing about `@mt/tools`). This route
 * ships the built `dist/**\/*.d.ts` of the workspace packages instead, so the editor reports what
 * `tsc` reports.
 *
 * Resolution: Monaco's TS worker implements `fileExists`/`readFile` only, no `directoryExists`, so
 * node-style `node_modules` walking cannot find a package. The payload mirrors the real paths
 * (`node_modules/@mt/core/dist/...`) but the browser supplies an explicit `paths` mapping
 * (`@mt/<pkg>` → `node_modules/@mt/<pkg>/dist/index.d.ts`) — see `COMPILER_OPTIONS` below.
 *
 * Cost control: the declaration set is ~800 KB, read once and cached in memory. The cache key is
 * the mtime of each package's `package.json`, `dist` directory and `dist/index.d.ts`, so a
 * rebuild (tsc writes through rename) invalidates it. `ETag` + `If-None-Match` → bodyless `304`.
 */

/** Workspace packages whose declarations the editor needs. `@mt/common` is pulled in by tools. */
const TYPING_PACKAGES = ['@mt/core', '@mt/common', '@mt/tools', '@mt/waypoint', '@mt/filters']

/**
 * Mirrors `tsconfig.base.json` (plus the `paths` bridge explained above). Two intentional
 * differences: the TS build bundled with Monaco 0.58 stops at `ES2020`, so `ESNext` (a superset,
 * `lib.esnext.full.d.ts`) stands in for the repo's `ES2022`, and it has no
 * `noUncheckedIndexedAccess` flag at all.
 */
const COMPILER_OPTIONS = {
  target: 'ESNext',
  module: 'ESNext',
  moduleResolution: 'NodeJs',
  strict: true,
  noImplicitAny: true,
  skipLibCheck: true,
  esModuleInterop: true,
  allowJs: false,
  noEmit: true,
  types: [] as string[],
  baseUrl: 'file:///',
  paths: { '@mt/*': ['node_modules/@mt/*/dist/index.d.ts'] },
}

export interface EditorTypingFile {
  /** Path relative to the virtual editor root, e.g. `node_modules/@mt/core/dist/index.d.ts`. */
  path: string
  content: string
}

export interface EditorTypingsPackage {
  name: string
  version: string
  declarations: number
  bytes: number
}

export interface EditorTypingsPayload {
  schemaVersion: 1
  version: string
  etag: string
  files: EditorTypingFile[]
  compilerOptions: typeof COMPILER_OPTIONS
  packages: EditorTypingsPackage[]
  bytes: number
}

let cache: { key: string; payload: EditorTypingsPayload } | null = null

export default defineEventHandler(async (event) => {
  try {
    const payload = await editorTypings()
    setHeader(event, 'ETag', payload.etag)
    setHeader(event, 'Cache-Control', 'private, max-age=0, must-revalidate')
    if (etagMatches(getRequestHeader(event, 'if-none-match'), payload.etag)) {
      setResponseStatus(event, 304)
      return null
    }
    return payload
  } catch (error) {
    return sendJsonError(event, error)
  }
})

/** Weak comparison (`W/"x"` == `"x"`), tolerant of a comma-separated validator list. */
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false
  if (header.trim() === '*') return true
  for (const candidate of header.split(',')) {
    if (candidate.trim().replace(/^W\//, '') === etag) return true
  }
  return false
}

async function editorTypings(): Promise<EditorTypingsPayload> {
  const located: Array<{ name: string; dir: string }> = []
  const fingerprint: string[] = []
  for (const name of TYPING_PACKAGES) {
    const dir = await locatePackage(name)
    if (!dir) continue
    located.push({ name, dir })
    fingerprint.push(
      [
        name,
        await mtimeOf(join(dir, 'package.json')),
        await mtimeOf(join(dir, 'dist')),
        await mtimeOf(join(dir, 'dist', 'index.d.ts')),
      ].join(':'),
    )
  }
  const key = fingerprint.join('|')
  if (cache && cache.key === key) return cache.payload

  const files: EditorTypingFile[] = []
  const packages: EditorTypingsPackage[] = []
  for (const { name, dir } of located) {
    const first = files.length
    await collectDeclarations(join(dir, 'dist'), `node_modules/${name}/dist`, files)
    const collected = files.slice(first)
    packages.push({
      name,
      version: await packageVersion(dir),
      declarations: collected.length,
      bytes: collected.reduce((sum, file) => sum + file.content.length, 0),
    })
  }
  if (files.length === 0) {
    throw new Error(
      'No @mt/<pkg> declaration files found — build the workspace packages first (`pnpm build`).',
    )
  }

  const version = createHash('sha256').update(key).digest('hex').slice(0, 16)
  const payload: EditorTypingsPayload = {
    schemaVersion: 1,
    version,
    etag: `"${version}"`,
    files,
    compilerOptions: COMPILER_OPTIONS,
    packages,
    bytes: 0,
  }
  payload.bytes = Buffer.byteLength(JSON.stringify(payload))
  cache = { key, payload }
  return payload
}

/**
 * Locate a workspace package without importing it (webui only depends on `@mt/core`, and the
 * `exports` map has no `require`/`./package.json` entry, so `require.resolve` cannot be used).
 * Walk up from this module and from the cwd, accepting either a linked `node_modules` copy or the
 * monorepo sibling `packages/<name>`.
 */
async function locatePackage(name: string, maxDepth = 12): Promise<string | null> {
  const bare = name.startsWith('@mt/') ? name.slice('@mt/'.length) : name
  const starts = new Set<string>([dirname(fileURLToPath(import.meta.url)), process.cwd()])
  const roots = new Set<string>()
  for (const start of starts) {
    let dir = start
    for (let depth = 0; depth < maxDepth; depth++) {
      roots.add(dir)
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  for (const root of roots) {
    for (const candidate of [join(root, 'node_modules', name), join(root, 'packages', bare)]) {
      if (await isDirectory(join(candidate, 'dist'))) return candidate
    }
  }
  return null
}

async function collectDeclarations(
  dir: string,
  prefix: string,
  out: EditorTypingFile[],
): Promise<void> {
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await collectDeclarations(full, `${prefix}/${entry.name}`, out)
    } else if (entry.name.endsWith('.d.ts')) {
      try {
        out.push({ path: `${prefix}/${entry.name}`, content: await readFile(full, 'utf-8') })
      } catch {
        // Vanished between readdir and read: the next request rebuilds the payload.
      }
    }
  }
}

async function packageVersion(dir: string): Promise<string> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(dir, 'package.json'), 'utf-8'))
    if (parsed && typeof parsed === 'object' && 'version' in parsed) {
      const version = (parsed as { version?: unknown }).version
      if (typeof version === 'string') return version
    }
  } catch {
    // Fall through: the version is informational only.
  }
  return '0.0.0'
}

async function mtimeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return 0
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}
