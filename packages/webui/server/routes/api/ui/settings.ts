import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWriteFile, readMtConfig } from '@mt/core'
import { type H3Event, defineEventHandler, readBody, setResponseStatus } from 'h3'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/ui/settings` → `{ ui }` (mt.json settings.ui, imports merged).
 * `PUT /api/ui/settings` ← `{ ui: {...} }`, deep-merged into the **base** mt.json atomically.
 *
 * The route mirrors the client field rules from `components/lib/ui-settings.ts`; the two lists
 * must stay in sync. Imported config files are never written.
 */

const MODES = ['editor', 'split', 'flow'] as const
const VIEWS = [
  'pipelines',
  'runs',
  'router',
  'workers',
  'settings',
  'info',
  'tools',
  'waypoints',
  'filters',
  'annotations',
  'lab',
  'vault',
  'skill',
  'mcp',
] as const
const MIN_SPLIT = 25
const MAX_SPLIT = 75

type Mode = (typeof MODES)[number]
type View = (typeof VIEWS)[number]

interface UiPatch {
  mode?: Mode
  split?: number
  sidebar?: { collapsed?: boolean; panel?: View | null }
  editor?: Record<string, unknown>
  policies?: Record<string, unknown>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value)
}

function isView(value: unknown): value is View {
  return typeof value === 'string' && (VIEWS as readonly string[]).includes(value)
}

function clampSplit(size: number): number {
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, size))
}

function parsePatch(value: unknown): { patch: UiPatch } | { error: string } {
  if (!isPlainObject(value)) return { error: 'ui must be an object' }
  const patch: UiPatch = {}

  if (value.mode !== undefined) {
    if (!isMode(value.mode)) return { error: 'ui.mode must be editor, split or flow' }
    patch.mode = value.mode
  }

  if (value.split !== undefined) {
    if (typeof value.split !== 'number' || !Number.isFinite(value.split)) {
      return { error: 'ui.split must be a finite number' }
    }
    patch.split = clampSplit(value.split)
  }

  if (value.sidebar !== undefined) {
    if (!isPlainObject(value.sidebar)) return { error: 'ui.sidebar must be an object' }
    const sidebar: UiPatch['sidebar'] = {}
    if (value.sidebar.collapsed !== undefined) {
      if (typeof value.sidebar.collapsed !== 'boolean') {
        return { error: 'ui.sidebar.collapsed must be a boolean' }
      }
      sidebar.collapsed = value.sidebar.collapsed
    }
    if (value.sidebar.panel !== undefined) {
      if (value.sidebar.panel !== null && !isView(value.sidebar.panel)) {
        return { error: 'ui.sidebar.panel must be a known view or null' }
      }
      sidebar.panel = value.sidebar.panel as View | null
    }
    patch.sidebar = sidebar
  }

  if (value.editor !== undefined) {
    if (!isPlainObject(value.editor)) return { error: 'ui.editor must be an object' }
    patch.editor = value.editor
  }

  if (value.policies !== undefined) {
    if (!isPlainObject(value.policies)) return { error: 'ui.policies must be an object' }
    patch.policies = value.policies
  }

  return { patch }
}

function deepMerge(
  base: Record<string, unknown>,
  over: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(over)) {
    const current = out[key]
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value
  }
  return out
}

async function readBaseConfig(path: string): Promise<Record<string, unknown>> {
  let raw: string
  try {
    raw = await readFile(path, 'utf-8')
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return {}
    throw error
  }
  const value: unknown = JSON.parse(raw)
  if (!isPlainObject(value)) throw new Error(`Invalid mt.json at ${path}: expected an object`)
  return value
}

function badRequest(event: H3Event, message: string) {
  setResponseStatus(event, 400)
  return { error: message }
}

export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  const method = event.method

  if (method === 'GET') {
    const config = await readMtConfig(projectRoot)
    const settings = isPlainObject(config.settings) ? config.settings : {}
    return { ui: isPlainObject(settings.ui) ? settings.ui : {} }
  }

  if (method !== 'PUT') {
    setResponseStatus(event, 405)
    return { error: 'Method not allowed' }
  }

  const body: unknown = await readBody(event)
  if (!isPlainObject(body) || !('ui' in body)) return badRequest(event, 'body must be { ui }')

  const parsed = parsePatch(body.ui)
  if ('error' in parsed) return badRequest(event, parsed.error)

  const path = join(projectRoot, 'mt.json')
  const base = await readBaseConfig(path)
  const settings = isPlainObject(base.settings) ? base.settings : {}
  const currentUi = isPlainObject(settings.ui) ? settings.ui : {}
  const ui = deepMerge(currentUi, parsed.patch as Record<string, unknown>)
  const next = { ...base, settings: { ...settings, ui } }
  await atomicWriteFile(path, `${JSON.stringify(next, null, 2)}\n`)
  return { ui }
})
