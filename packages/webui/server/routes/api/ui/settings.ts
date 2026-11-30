import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWriteFile, readMtConfig } from '@mt/core'
import { type H3Event, defineEventHandler, readBody, setResponseStatus } from 'h3'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/ui/settings` → `{ ui }`: `mt.json -> settings.ui` (imports merged) as a read-only
 * base, with the `.mt/ui-settings.json` overlay merged over it.
 * `PUT /api/ui/settings` ← `{ ui: {...} }`, deep-merged into the overlay atomically.
 *
 * UI preferences belong to the machine, not the project, so `mt.json` and every imported config
 * file are never written; `.mt/` is gitignored (repo root and each sample).
 *
 * The route mirrors the client field rules from `components/lib/ui-settings.ts`; the two lists
 * must stay in sync.
 */

const MODES = ['editor', 'split', 'flow'] as const
const VIEWS = [
  'explorer',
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
const VIEW_MODES = ['pretty', 'diff', 'raw'] as const
const DRAWER_SIZES = ['sm', 'md', 'xl'] as const
const KEEP_ALIVE_TABS = { min: 1, max: 20 } as const
const MAX_OPEN_TABS = { min: 0, max: 100 } as const

type Mode = (typeof MODES)[number]
type View = (typeof VIEWS)[number]
type ViewMode = (typeof VIEW_MODES)[number]
type DrawerSize = (typeof DRAWER_SIZES)[number]

interface UiPatch {
  mode?: Mode
  split?: number
  sidebar?: {
    collapsed?: boolean
    panel?: View | null
    explorer?: { expanded: string[] }
  }
  editor?: Record<string, unknown>
  views?: Record<string, ViewMode>
  drawerSizes?: Record<string, DrawerSize>
  memory?: {
    keepAliveTabs?: number
    maxOpenTabs?: number
    pauseBackground?: boolean
  }
  policies?: Record<string, unknown>
}

/** Explorer persistence cap: expanded dirs beyond this are dropped, not rejected. */
const MAX_EXPLORER_EXPANDED = 200
const MAX_EXPLORER_PATH_LENGTH = 512

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value)
}

function isView(value: unknown): value is View {
  return typeof value === 'string' && (VIEWS as readonly string[]).includes(value)
}

function isViewMode(value: unknown): value is ViewMode {
  return typeof value === 'string' && (VIEW_MODES as readonly string[]).includes(value)
}

function isDrawerSize(value: unknown): value is DrawerSize {
  return typeof value === 'string' && (DRAWER_SIZES as readonly string[]).includes(value)
}

function isRecordKey(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function clampSplit(size: number): number {
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, size))
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)))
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
    if (value.sidebar.explorer !== undefined) {
      const explorer = value.sidebar.explorer
      if (!isPlainObject(explorer) || !Array.isArray(explorer.expanded)) {
        return { error: 'ui.sidebar.explorer.expanded must be an array of strings' }
      }
      const expanded: string[] = []
      for (const entry of explorer.expanded) {
        if (typeof entry !== 'string') {
          return { error: 'ui.sidebar.explorer.expanded must be an array of strings' }
        }
        if (entry.length > 0 && entry.length <= MAX_EXPLORER_PATH_LENGTH) expanded.push(entry)
      }
      sidebar.explorer = { expanded: expanded.slice(0, MAX_EXPLORER_EXPANDED) }
    }
    patch.sidebar = sidebar
  }

  if (value.editor !== undefined) {
    if (!isPlainObject(value.editor)) return { error: 'ui.editor must be an object' }
    patch.editor = value.editor
  }

  if (value.views !== undefined) {
    if (!isPlainObject(value.views)) return { error: 'ui.views must be an object' }
    const views: Record<string, ViewMode> = {}
    for (const [surface, mode] of Object.entries(value.views)) {
      if (!isRecordKey(surface)) return { error: 'ui.views keys must be non-empty strings' }
      if (!isViewMode(mode)) {
        return { error: `ui.views.${surface} must be pretty, diff or raw` }
      }
      views[surface] = mode
    }
    patch.views = views
  }

  if (value.drawerSizes !== undefined) {
    if (!isPlainObject(value.drawerSizes)) return { error: 'ui.drawerSizes must be an object' }
    const drawerSizes: Record<string, DrawerSize> = {}
    for (const [kind, size] of Object.entries(value.drawerSizes)) {
      if (!isRecordKey(kind)) return { error: 'ui.drawerSizes keys must be non-empty strings' }
      if (!isDrawerSize(size)) return { error: `ui.drawerSizes.${kind} must be sm, md or xl` }
      drawerSizes[kind] = size
    }
    patch.drawerSizes = drawerSizes
  }

  if (value.memory !== undefined) {
    if (!isPlainObject(value.memory)) return { error: 'ui.memory must be an object' }
    const memory: NonNullable<UiPatch['memory']> = {}
    if (value.memory.keepAliveTabs !== undefined) {
      if (
        typeof value.memory.keepAliveTabs !== 'number' ||
        !Number.isFinite(value.memory.keepAliveTabs)
      ) {
        return { error: 'ui.memory.keepAliveTabs must be a finite number' }
      }
      memory.keepAliveTabs = clampInt(
        value.memory.keepAliveTabs,
        KEEP_ALIVE_TABS.min,
        KEEP_ALIVE_TABS.max,
      )
    }
    if (value.memory.maxOpenTabs !== undefined) {
      if (
        typeof value.memory.maxOpenTabs !== 'number' ||
        !Number.isFinite(value.memory.maxOpenTabs)
      ) {
        return { error: 'ui.memory.maxOpenTabs must be a finite number' }
      }
      memory.maxOpenTabs = clampInt(value.memory.maxOpenTabs, MAX_OPEN_TABS.min, MAX_OPEN_TABS.max)
    }
    if (value.memory.pauseBackground !== undefined) {
      if (typeof value.memory.pauseBackground !== 'boolean') {
        return { error: 'ui.memory.pauseBackground must be a boolean' }
      }
      memory.pauseBackground = value.memory.pauseBackground
    }
    patch.memory = memory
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

/** Gitignored, machine-owned durable copy of `settings.ui`, resolved under the project root. */
function overlayPathOf(projectRoot: string): string {
  return join(projectRoot, '.mt', 'ui-settings.json')
}

/** `mt.json -> settings.ui` with `imports` merged; a malformed file throws (500). */
async function readBaseUi(projectRoot: string): Promise<Record<string, unknown>> {
  const config = await readMtConfig(projectRoot)
  const settings = isPlainObject(config.settings) ? config.settings : {}
  return isPlainObject(settings.ui) ? settings.ui : {}
}

/** `.mt/ui-settings.json` → its `ui` object; missing, unreadable or corrupt starts from `{}`. */
async function readOverlayUi(path: string): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf-8'))
    return isPlainObject(value) && isPlainObject(value.ui) ? value.ui : {}
  } catch {
    return {}
  }
}

function badRequest(event: H3Event, message: string) {
  setResponseStatus(event, 400)
  return { error: message }
}

export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  const method = event.method

  if (method === 'GET') {
    const base = await readBaseUi(projectRoot)
    const overlay = await readOverlayUi(overlayPathOf(projectRoot))
    return { ui: deepMerge(base, overlay) }
  }

  if (method !== 'PUT') {
    setResponseStatus(event, 405)
    return { error: 'Method not allowed' }
  }

  const body: unknown = await readBody(event)
  if (!isPlainObject(body) || !('ui' in body)) return badRequest(event, 'body must be { ui }')

  const parsed = parsePatch(body.ui)
  if ('error' in parsed) return badRequest(event, parsed.error)

  // Reading the base first means a malformed mt.json is a 500 before anything is written.
  const base = await readBaseUi(projectRoot)
  const overlayPath = overlayPathOf(projectRoot)
  const ui = deepMerge(await readOverlayUi(overlayPath), parsed.patch as Record<string, unknown>)
  await atomicWriteFile(overlayPath, `${JSON.stringify({ ui }, null, 2)}\n`, {
    createParent: true,
  })
  return { ui: deepMerge(base, ui) }
})
