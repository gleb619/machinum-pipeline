/**
 * `GET /api/editor/typings` client (plan T447).
 *
 * The studio editor needs the real `@mt/*` declaration files to type-check a pipeline the way
 * `tsc` does. They are ~800 KB, so the payload is cached in `localStorage` under `version` and a
 * reload (or an offline session) applies the last good copy without waiting for the network.
 *
 * Nothing here throws: a failed request or a broken cache entry returns `null` and the editor
 * keeps its curated fallback (`panes/editor-typings.ts`).
 */

export interface EditorTypingFile {
  /** Path relative to the virtual editor root, e.g. `node_modules/@mt/core/dist/index.d.ts`. */
  path: string
  content: string
}

export interface EditorTypingsCompilerOptions {
  target?: string
  module?: string
  moduleResolution?: string
  strict?: boolean
  noImplicitAny?: boolean
  noUncheckedIndexedAccess?: boolean
  skipLibCheck?: boolean
  esModuleInterop?: boolean
  allowJs?: boolean
  noEmit?: boolean
  types?: string[]
  baseUrl?: string
  paths?: Record<string, string[]>
}

export interface EditorTypingsPayload {
  version: string
  files: EditorTypingFile[]
  compilerOptions?: EditorTypingsCompilerOptions
}

export const EDITOR_TYPINGS_ENDPOINT = '/api/editor/typings'
export const EDITOR_TYPINGS_STORAGE_KEY = 'mt.editor.typings.v1'

/** Storage surface used here — `localStorage` in a browser, a plain object in tests. */
export interface EditorTypingsStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Virtual root the editor registers every declaration file under (`file:///node_modules/...`). */
export const EDITOR_TYPING_ROOT = 'file:///'

/** `node_modules/@mt/core/dist/index.d.ts` → `file:///node_modules/@mt/core/dist/index.d.ts`. */
export function editorTypingUri(path: string): string {
  return EDITOR_TYPING_ROOT + path.replace(/^\/+/, '')
}

export function isEditorTypingsPayload(value: unknown): value is EditorTypingsPayload {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { version?: unknown; files?: unknown }
  if (typeof candidate.version !== 'string' || candidate.version === '') return false
  if (!Array.isArray(candidate.files) || candidate.files.length === 0) return false
  return candidate.files.every((file: unknown) => {
    if (typeof file !== 'object' || file === null) return false
    const entry = file as { path?: unknown; content?: unknown }
    return (
      typeof entry.path === 'string' &&
      entry.path !== '' &&
      typeof entry.content === 'string' &&
      !entry.path.startsWith('/')
    )
  })
}

/** Browser `localStorage`, or `null` when the page has none (SSR, privacy mode, tests). */
export function defaultTypingsStorage(): EditorTypingsStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Last good payload, or `null` when absent, unreadable or shaped differently than the API. */
export function readCachedEditorTypings(
  storage: EditorTypingsStorage | null = defaultTypingsStorage(),
): EditorTypingsPayload | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(EDITOR_TYPINGS_STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isEditorTypingsPayload(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Persist the payload; a full/blocked store is ignored (the fetch still applied this session). */
export function writeCachedEditorTypings(
  payload: EditorTypingsPayload,
  storage: EditorTypingsStorage | null = defaultTypingsStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(EDITOR_TYPINGS_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export interface FetchEditorTypingsOptions {
  fetchImpl?: typeof fetch
  storage?: EditorTypingsStorage | null
  signal?: AbortSignal
}

/**
 * Fetch the declaration bundle once and cache it. Returns `null` on any failure so the caller can
 * stay on the fallback; a successful payload is written to `storage` before it is returned.
 */
export async function fetchEditorTypings(
  options: FetchEditorTypingsOptions = {},
): Promise<EditorTypingsPayload | null> {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchImpl) return null
  try {
    const response = await fetchImpl(EDITOR_TYPINGS_ENDPOINT, {
      headers: { accept: 'application/json' },
      signal: options.signal,
    })
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (!isEditorTypingsPayload(body)) return null
    writeCachedEditorTypings(body, options.storage)
    return body
  } catch {
    return null
  }
}
