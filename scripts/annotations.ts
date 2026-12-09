// Repo-dev-only annotation listing. Requires `pnpm build` first; never shipped in the mt binary.
// Dynamic imports keep one @mt/core instance when tsx runs this file as CommonJS.
import { readdirSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AnnotationKind, AnnotationRecord } from '../packages/core/dist/index.js'

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0)
  throw error
})

const USAGE = `Usage: pnpm annotations [options]

Lists annotations registered by built @mt/core, @mt/waypoint, @mt/tools, @mt/filters and
@mt/cli command modules. Run \`pnpm build\` first.

Print a Markdown table (default), or JSON with --json.

Options:
  --kind <kind>       Filter by kind: tool | waypoint | useCase | category | filter
  --json              Print a JSON array instead of Markdown
  --manifest <path>   Write the webui annotation manifest to <path> (T404)
  -h, --help          Show this help
`

const CLI_COMMANDS_DIST = join('packages', 'cli', 'dist', 'commands')
const SKIP_SUFFIXES = ['.test.js', '.d.ts', '.map']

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

/** Sorted built command modules; importing one registers its annotate() calls. */
export function cliCommandModules(root: string): string[] {
  return walkJsModules(resolve(root, CLI_COMMANDS_DIST))
}

interface AnnotationRow {
  kind: AnnotationKind
  id: string
  categories: string[]
  name: string
  description: string
  refs: string[]
  targetName: string
}

function buildRows(records: readonly AnnotationRecord[]): AnnotationRow[] {
  const rows = new Map<string, AnnotationRow>()
  for (const { annotation, targetName } of records) {
    const id = 'id' in annotation ? annotation.id : ''
    const categories = 'categories' in annotation ? [...annotation.categories] : []
    const label = id || categories.join(',')
    const key = `${annotation.kind}\u0000${label}\u0000${targetName}`
    if (rows.has(key)) continue
    rows.set(key, {
      kind: annotation.kind,
      id,
      categories,
      name: annotation.name ?? targetName,
      description: annotation.description ?? '',
      refs: [...annotation.refs],
      targetName,
    })
  }
  return [...rows.values()].sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) ||
      (a.id || a.categories.join(',')).localeCompare(b.id || b.categories.join(',')),
  )
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replace(/\r\n?|\n/g, '<br>')
}

/** Loud check: one `FT###` per filter or alias, never a silently duplicated id. */
export function assertUniqueFilterIds(records: readonly AnnotationRecord[]): void {
  const byId = new Map<string, string>()
  for (const { annotation, targetName } of records) {
    if (annotation.kind !== 'filter' || !('id' in annotation)) continue
    const previous = byId.get(annotation.id)
    if (previous !== undefined) {
      throw new Error(
        `duplicate filter annotation ${annotation.id}: '${previous}' and '${targetName}'`,
      )
    }
    byId.set(annotation.id, targetName)
  }
}

/** One `GET /api/annotations` row; the webui reads it from the checked-in manifest (T404). */
interface ManifestRow {
  id: string
  kind: AnnotationKind
  annotationId: string
  categories: string[]
  name: string
  description: string | null
  refs: string[]
  target: string
}

/**
 * Registry rows flattened for the webui. The key keeps the annotation label and target so two
 * use cases that share a `UC###` (deliberate) stay distinct rows.
 */
function buildManifestRows(rows: readonly AnnotationRow[]): ManifestRow[] {
  return rows.map((row) => ({
    id: `${row.kind}:${row.id || row.categories.join('|')}:${row.targetName}`,
    kind: row.kind,
    annotationId: row.id,
    categories: row.categories,
    name: row.name,
    description: row.description === '' ? null : row.description,
    refs: row.refs,
    target: row.targetName,
  }))
}

async function writeManifest(path: string, records: readonly AnnotationRecord[]): Promise<void> {
  const rows = buildManifestRows(buildRows(records))
  const document = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: 'scripts/annotations.ts',
    rows,
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  console.error(`Wrote ${rows.length} annotation rows to ${path}`)
}

function renderMarkdown(rows: readonly AnnotationRow[]): string {
  const headers = ['KIND', 'ID', 'NAME', 'REFS', 'TARGET']
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`]
  for (const row of rows) {
    // Category annotations have no id; show their category names in the ID column.
    const id = row.id || row.categories.join(',')
    const cells = [row.kind, id, row.name, row.refs.join(', '), row.targetName]
    lines.push(`| ${cells.map(escapeCell).join(' | ')} |`)
  }
  return lines.join('\n')
}

type CoreAnnotations = typeof import('../packages/core/dist/index.js')

/** Load core and every package that registers annotations at module scope. */
async function loadCoreAnnotations(): Promise<CoreAnnotations> {
  const core = await import('../packages/core/dist/index.js')
  // Import for side effects: register every tool, waypoint and builtin filter annotation.
  await import('../packages/waypoint/dist/index.js')
  await import('../packages/tools/dist/index.js')
  await import('../packages/filters/dist/index.js')
  // CLI commands are lazily imported by the entry point, so import them here to register their
  // module-scope annotate() calls.
  for (const modulePath of cliCommandModules(process.cwd())) {
    await import(pathToFileURL(modulePath).href)
  }
  return core
}

async function main(): Promise<void> {
  const { ANNOTATION_KINDS, listAnnotations } = await loadCoreAnnotations()

  const parseKind = (value: string | undefined): AnnotationKind => {
    if (!value) {
      console.error(`Error: --kind requires a value (${ANNOTATION_KINDS.join(', ')})`)
      process.exit(1)
    }
    if (!(ANNOTATION_KINDS as readonly string[]).includes(value)) {
      console.error(
        `Error: Unknown annotation kind '${value}' — allowed: ${ANNOTATION_KINDS.join(', ')}`,
      )
      process.exit(1)
    }
    return value as AnnotationKind
  }

  const args = process.argv.slice(2)
  let kind: AnnotationKind | undefined
  let json = false
  let manifestPath: string | undefined

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '-h' || arg === '--help') {
      console.log(USAGE)
      return
    }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--kind') {
      kind = parseKind(args[++i])
      continue
    }
    if (arg.startsWith('--kind=')) {
      kind = parseKind(arg.slice('--kind='.length))
      continue
    }
    if (arg === '--manifest') {
      manifestPath = args[++i]
      if (!manifestPath) {
        console.error('Error: --manifest requires a path')
        process.exit(1)
      }
      continue
    }
    if (arg.startsWith('--manifest=')) {
      manifestPath = arg.slice('--manifest='.length)
      continue
    }
    console.error(`Error: Unknown option for pnpm annotations: ${arg}`)
    process.exit(1)
  }

  const records = listAnnotations(kind)
  assertUniqueFilterIds(records)

  if (manifestPath !== undefined) {
    await writeManifest(manifestPath, records)
    return
  }

  const rows = buildRows(records)
  if (json) {
    console.log(JSON.stringify(rows, null, 2))
  } else {
    console.log(renderMarkdown(rows))
  }
}

const invokedAsScript = process.argv[1]?.endsWith('annotations.ts') ?? false
if (invokedAsScript) {
  main().catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
