// Repo-dev-only filter catalogue report. Requires `pnpm build` first; never shipped in the mt binary.
// Dynamic imports keep one @mt/core instance when tsx runs this file as CommonJS.
import { readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { IdAnnotation } from '../packages/core/dist/index.js'

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0)
  throw error
})

const USAGE = `Usage: pnpm filters [--json]

Prints a filter catalogue for packages/filters/dist modules (FT### annotations + code aliases).
Run \`pnpm build\` first.

Print a Markdown table (default), or JSON with --json.

Options:
  --json          Print a JSON array instead of Markdown
  -h, --help      Show this help
`

const FILTER_DIST = join('packages', 'filters', 'dist')
const FILTER_SRC = join('packages', 'filters', 'src')
const SKIP_SUFFIXES = ['.test.js', '.d.ts', '.map']

/** One declared parameter, as the `FT###` annotation records it. */
interface ParamEntry {
  name: string
  in: 'path' | 'query'
  type: string
}

/**
 * A builtin definition record as exported by `packages/filters/src/<name>.ts`: the output of
 * `defineBuiltinFilter()`. The `FT###` annotation is attached to this record with `annotate()`
 * (read it with `annotationOf`), not to the frozen registry entry.
 */
interface FilterView {
  readonly name: string
  readonly uri: string
  readonly filter: object
}

/** A builtin alias definition record: the output of `defineBuiltinFilterAlias()`. */
interface FilterAliasView {
  readonly alias: string
  readonly uri: string
  readonly target: string
}

/** Where a definition was found: source path, exported symbol name and its FT annotation. */
interface DefinitionFound {
  source: string
  exportName: string
  annotation: IdAnnotation
}

/** Reads the `FT###` annotation attached to a definition record. */
type FilterAnnotationReader = (target: object) => IdAnnotation | undefined

interface FilterRow {
  id: string
  filter: string
  exportName: string
  uri: string
  usage: string
  appliesTo: string
  pathParams: ParamEntry[]
  queryParams: ParamEntry[]
  description: string
  source: string
}

interface AliasRow {
  id: string
  alias: string
  target: string
  description: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFilterView(value: unknown): value is FilterView {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.uri === 'string' &&
    isRecord(value.filter)
  )
}

function isFilterAliasView(value: unknown): value is FilterAliasView {
  return (
    isRecord(value) &&
    typeof value.alias === 'string' &&
    typeof value.uri === 'string' &&
    typeof value.target === 'string'
  )
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** The declared params recorded in the annotation meta (one `{ name, in, type }` per entry). */
function paramsOf(annotation: IdAnnotation): ParamEntry[] {
  const raw = annotation.meta.params
  if (!Array.isArray(raw)) return []
  const params: ParamEntry[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const name = stringOf(entry.name)
    if (name === '') continue
    const position = entry.in === 'query' ? 'query' : 'path'
    params.push({ name, in: position, type: stringOf(entry.type) || 'unknown' })
  }
  return params
}

/** Repo-relative `*.js` modules under `packages/filters/dist` (test/d.ts/map excluded). */
function walkJsModules(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...walkJsModules(path))
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue
    if (SKIP_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) continue
    found.push(path)
  }
  return found.sort()
}

/** Repo-relative `packages/filters/src/<same relative path>.ts` for a dist module. */
function packageSourceOf(modulePath: string): string {
  const rel = relative(FILTER_DIST, modulePath).replaceAll('\\', '/')
  return `${FILTER_SRC.replaceAll('\\', '/')}/${rel.replace(/\.js$/, '.ts')}`
}

function requireFilterAnnotation(
  definition: object,
  label: string,
  readFilterAnnotation: FilterAnnotationReader,
): IdAnnotation {
  const annotation = readFilterAnnotation(definition)
  if (annotation === undefined) {
    throw new Error(
      `filter definition '${label}' has no FT annotation — call annotate(record, filter('FT###'))`,
    )
  }
  return annotation
}

function recordDefinition<T extends object>(
  seen: Map<T, DefinitionFound>,
  value: T,
  found: DefinitionFound,
  modulePath: string,
  rootBarrel: string,
  rootBarrelSource: string,
): void {
  const existing = seen.get(value)
  if (existing === undefined) {
    seen.set(value, found)
    return
  }
  // The root barrel only re-exports definitions; prefer the defining module's source path.
  if (existing.source === rootBarrelSource && modulePath !== rootBarrel) {
    seen.set(value, found)
  }
}

async function collectDefinitions(readFilterAnnotation: FilterAnnotationReader): Promise<{
  filters: Map<FilterView, DefinitionFound>
  aliases: Map<FilterAliasView, DefinitionFound>
}> {
  const filters = new Map<FilterView, DefinitionFound>()
  const aliases = new Map<FilterAliasView, DefinitionFound>()
  const rootBarrel = join(FILTER_DIST, 'index.js')
  const rootBarrelSource = packageSourceOf(rootBarrel)
  for (const modulePath of walkJsModules(FILTER_DIST)) {
    const mod = await import(pathToFileURL(resolve(modulePath)).href)
    const source = packageSourceOf(modulePath)
    for (const [exportName, value] of Object.entries(mod)) {
      if (isFilterView(value)) {
        recordDefinition(
          filters,
          value,
          {
            source,
            exportName,
            annotation: requireFilterAnnotation(value, value.name, readFilterAnnotation),
          },
          modulePath,
          rootBarrel,
          rootBarrelSource,
        )
      } else if (isFilterAliasView(value)) {
        recordDefinition(
          aliases,
          value,
          {
            source,
            exportName,
            annotation: requireFilterAnnotation(value, value.alias, readFilterAnnotation),
          },
          modulePath,
          rootBarrel,
          rootBarrelSource,
        )
      }
    }
  }
  return { filters, aliases }
}

/** Loud check: one `FT###` per filter or alias, never a silently duplicated id. */
export function assertUniqueFilterIds(identities: readonly { id: string; label: string }[]): void {
  const byId = new Map<string, string>()
  for (const { id, label } of identities) {
    const previous = byId.get(id)
    if (previous !== undefined) {
      throw new Error(`duplicate FT id ${id}: '${previous}' and '${label}'`)
    }
    byId.set(id, label)
  }
}

/** Numeric part of a filter id (`FT008` → 8), or Infinity when there is no number. */
function idNumber(id: string): number {
  const match = /(\d+)/.exec(id)
  return match ? Number.parseInt(match[1] ?? '0', 10) : Number.POSITIVE_INFINITY
}

/** `filter://between` plus its declared params → the form an author writes (`filter://between/<range>`). */
function usageOf(uri: string, params: readonly ParamEntry[]): string {
  const path = params.filter((param) => param.in === 'path')
  const query = params.filter((param) => param.in === 'query')
  const suffix = path.map((param) => `/<${param.name}>`).join('')
  const search = query.map((param) => `${param.name}=<${param.type}>`).join('&')
  return `${uri}${suffix}${search.length === 0 ? '' : `?${search}`}`
}

function paramCell(params: readonly ParamEntry[]): string {
  return params.map((param) => `${param.name}:${param.type}`).join(', ')
}

function buildRows(seen: ReadonlyMap<FilterView, DefinitionFound>): FilterRow[] {
  const rows: FilterRow[] = []
  for (const [definition, found] of seen) {
    const annotation = found.annotation
    const params = paramsOf(annotation)
    rows.push({
      id: annotation.id,
      filter: definition.name,
      exportName: found.exportName,
      uri: definition.uri,
      usage: usageOf(definition.uri, params),
      appliesTo: stringOf(annotation.meta.appliesTo) || 'exchange',
      pathParams: params.filter((param) => param.in === 'path'),
      queryParams: params.filter((param) => param.in === 'query'),
      description: annotation.description ?? '',
      source: found.source,
    })
  }
  return rows.sort((a, b) => idNumber(a.id) - idNumber(b.id) || a.id.localeCompare(b.id))
}

function buildAliasRows(
  registered: readonly { alias: string; target: string; description?: string }[],
  seen: ReadonlyMap<FilterAliasView, DefinitionFound>,
): AliasRow[] {
  const annotationByAlias = new Map<string, IdAnnotation>()
  for (const [definition, found] of seen) {
    annotationByAlias.set(definition.alias, found.annotation)
  }
  return registered.map((entry) => {
    const annotation = annotationByAlias.get(entry.alias)
    if (annotation === undefined) {
      throw new Error(
        `registered filter alias '${entry.alias}' has no FT annotation — call annotate(record, filter('FT###'))`,
      )
    }
    return {
      id: annotation.id,
      alias: entry.alias,
      target: entry.target,
      description: entry.description ?? '',
    }
  })
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replace(/\r\n?|\n/g, '<br>')
}

function cell(value: string): string {
  return value === '' ? '—' : escapeCell(value)
}

function renderFilterTable(rows: readonly FilterRow[]): string[] {
  const headers = [
    'FT ID',
    'Filter',
    'Usage',
    'Export',
    'Applies to',
    'Path params',
    'Query options',
    'Description',
    'Source',
  ]
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`]
  for (const row of rows) {
    const cells = [
      cell(row.id),
      cell(row.filter),
      cell(row.usage),
      cell(row.exportName),
      cell(row.appliesTo),
      cell(paramCell(row.pathParams)),
      cell(paramCell(row.queryParams)),
      cell(row.description),
      cell(row.source),
    ]
    lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines
}

function renderMarkdown(rows: readonly FilterRow[], aliases: readonly AliasRow[]): string {
  const lines = [
    '# Filter catalogue',
    '',
    `${rows.length} builtin filters, ${aliases.length} code-registered aliases.`,
    '',
    ...renderFilterTable(rows),
    '',
  ]
  if (aliases.length === 0) return lines.join('\n')
  lines.push('| FT | Alias | Target | Description |', '|---|---|---|---|')
  for (const alias of aliases) {
    lines.push(
      `| ${cell(alias.id)} | ${cell(alias.alias)} | ${cell(alias.target)} | ${cell(alias.description)} |`,
    )
  }
  return lines.join('\n')
}

async function main(): Promise<void> {
  let json = false
  for (const arg of process.argv.slice(2)) {
    if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      return
    }
    if (arg === '--json') {
      json = true
      continue
    }
    console.error(`Error: Unknown option for pnpm filters: ${arg}`)
    process.exit(1)
  }

  const core = await import('../packages/core/dist/index.js')
  // Import for side effects: register every builtin filter and alias, sealing their FT### annotations.
  await import('../packages/filters/dist/index.js')

  const readFilterAnnotation: FilterAnnotationReader = (target) =>
    core.annotationOf(target, 'filter')
  const { filters: seen, aliases: seenAliases } = await collectDefinitions(readFilterAnnotation)
  const rows = buildRows(seen)
  const aliases = buildAliasRows(core.listFilterAliases(), seenAliases)
  assertUniqueFilterIds([
    ...rows.map((row) => ({ id: row.id, label: row.filter })),
    ...aliases.map((row) => ({ id: row.id, label: row.alias })),
  ])
  console.log(
    json ? JSON.stringify({ filters: rows, aliases }, null, 2) : renderMarkdown(rows, aliases),
  )
}

const invokedAsScript = process.argv[1]?.endsWith('filters.ts') ?? false
if (invokedAsScript) {
  main().catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
