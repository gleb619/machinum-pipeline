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
 * `defineBuiltinFilter()`, carrying its name, registered filter and sealed `FT###` annotation.
 * The annotation lives on this record, not on the frozen registry entry (`@mt/core` freezes
 * every registered filter, so annotations cannot be attached to it).
 */
interface FilterView {
  readonly name: string
  readonly uri: string
  readonly annotation: IdAnnotation
}

/** Where a filter was found: source path and exported symbol name. */
interface FilterFound {
  source: string
  exportName: string
}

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
  alias: string
  target: string
  description: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIdAnnotation(value: unknown): value is IdAnnotation {
  return isRecord(value) && value.kind === 'filter' && typeof value.id === 'string'
}

function isFilterView(value: unknown): value is FilterView {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.uri === 'string' &&
    isRecord(value.filter) &&
    isIdAnnotation(value.annotation)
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

async function collectFilters(seen: Map<FilterView, FilterFound>): Promise<void> {
  const rootBarrel = join(FILTER_DIST, 'index.js')
  const rootBarrelSource = packageSourceOf(rootBarrel)
  for (const modulePath of walkJsModules(FILTER_DIST)) {
    const mod = await import(pathToFileURL(resolve(modulePath)).href)
    for (const [exportName, value] of Object.entries(mod)) {
      if (!isFilterView(value)) continue
      const found = seen.get(value)
      if (found) {
        // The root barrel only re-exports definitions; prefer the defining module's source path.
        if (found.source === rootBarrelSource && modulePath !== rootBarrel) {
          seen.set(value, { source: packageSourceOf(modulePath), exportName })
        }
        continue
      }
      seen.set(value, { source: packageSourceOf(modulePath), exportName })
    }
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

function buildRows(seen: ReadonlyMap<FilterView, FilterFound>): FilterRow[] {
  const rows: FilterRow[] = []
  for (const [definition, found] of seen) {
    const annotation = definition.annotation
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
  lines.push('| Alias | Target | Description |', '|---|---|---|')
  for (const alias of aliases) {
    lines.push(`| ${cell(alias.alias)} | ${cell(alias.target)} | ${cell(alias.description)} |`)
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

  const { listFilterAliases } = await import('../packages/core/dist/index.js')
  // Import for side effects: register every builtin filter and seal its FT### annotation.
  await import('../packages/filters/dist/index.js')

  const seen = new Map<FilterView, FilterFound>()
  await collectFilters(seen)
  const rows = buildRows(seen)
  const aliases: AliasRow[] = listFilterAliases().map((entry) => ({
    alias: entry.alias,
    target: entry.target,
    description: entry.description ?? '',
  }))
  console.log(
    json ? JSON.stringify({ filters: rows, aliases }, null, 2) : renderMarkdown(rows, aliases),
  )
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
