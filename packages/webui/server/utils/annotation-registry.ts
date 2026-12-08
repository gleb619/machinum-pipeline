import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Annotation catalogue behind `GET /api/annotations` (T404).
 *
 * The registry is process-wide runtime metadata (`listAnnotations()`). The backend may import only
 * `@mt/core`, and the serving process does not load `@mt/tools` or `@mt/waypoint`, so the rows are
 * generated from the built packages by `pnpm annotations:manifest` and checked in. A missing or
 * malformed manifest answers `available: false` with a warning: the screen must never render a
 * half-true registry.
 */

export const ANNOTATION_REGISTRY_KINDS = [
  'tool',
  'waypoint',
  'useCase',
  'category',
  'filter',
] as const

export type AnnotationRegistryKind = (typeof ANNOTATION_REGISTRY_KINDS)[number]

export interface AnnotationRegistryRow {
  /** Stable row key: `<kind>:<annotationId|categories>:<target>`. */
  id: string
  kind: AnnotationRegistryKind
  /** `TL###` / `WT###` / `UC###` / `FT###`; empty for a category row. */
  annotationId: string
  categories: string[]
  name: string
  description: string | null
  refs: string[]
  /** Name of the annotated value: tool, command function or waypoint factory. */
  target: string
}

export interface AnnotationRegistry {
  schemaVersion: 1
  /** False when the generated manifest is missing, unreadable or malformed. */
  available: boolean
  /** Manifest generation time; `null` when unavailable. */
  generatedAt: string | null
  rows: AnnotationRegistryRow[]
  warnings: string[]
}

function manifestPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), 'annotation-manifest.json')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

function isKind(value: unknown): value is AnnotationRegistryKind {
  return ANNOTATION_REGISTRY_KINDS.includes(value as AnnotationRegistryKind)
}

function isRow(value: unknown): value is AnnotationRegistryRow {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    isKind(value.kind) &&
    typeof value.annotationId === 'string' &&
    isStringArray(value.categories) &&
    typeof value.name === 'string' &&
    (value.description === null || typeof value.description === 'string') &&
    isStringArray(value.refs) &&
    typeof value.target === 'string'
  )
}

function unavailable(warning: string): AnnotationRegistry {
  return { schemaVersion: 1, available: false, generatedAt: null, rows: [], warnings: [warning] }
}

/**
 * Read one manifest document. `path` defaults to the checked-in file next to this module, so the
 * source server and the built server read the same rows; tests pass a temporary file.
 */
export async function loadAnnotationRegistry(
  path: string = manifestPath(),
): Promise<AnnotationRegistry> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return unavailable(
      `Annotation manifest missing at ${path}. Run \`pnpm annotations:manifest\` and rebuild.`,
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return unavailable(`Annotation manifest at ${path} is not valid JSON.`)
  }
  if (!isRecord(parsed)) {
    return unavailable(`Annotation manifest at ${path} is not a JSON object.`)
  }
  if (parsed.schemaVersion !== 1) {
    return unavailable(
      `Annotation manifest at ${path} has schemaVersion ${String(parsed.schemaVersion)}; expected 1.`,
    )
  }
  if (typeof parsed.generatedAt !== 'string') {
    return unavailable(`Annotation manifest at ${path} has no generatedAt timestamp.`)
  }
  if (!Array.isArray(parsed.rows) || !parsed.rows.every(isRow)) {
    return unavailable(`Annotation manifest at ${path} has malformed rows.`)
  }

  return {
    schemaVersion: 1,
    available: true,
    generatedAt: parsed.generatedAt,
    rows: parsed.rows,
    warnings: [],
  }
}
