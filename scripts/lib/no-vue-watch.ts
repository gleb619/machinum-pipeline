/**
 * Scanner core for the no-`watch` gate (`scripts/lint-no-vue-watch.ts`).
 *
 * Extracts `<script>` blocks with line offsets, resolves Vue import aliases/namespaces with the
 * TypeScript AST, finds watch-family calls, and evaluates `// vue-watch-allow:` pragmas. The gate
 * is strict: every call site needs a valid pragma, so there is no baseline ratchet.
 */
import ts from 'typescript'

const WATCH = new Set(['watch', 'watchEffect', 'watchSyncEffect', 'watchPostEffect'])
const PRAGMA = /\/\/\s*vue-watch-allow:\s*(.*)$/
export const MIN_REASON = 8

export interface ScriptBlock {
  code: string
  /** 1-based line of the original file where `code`'s first line starts. */
  startLine: number
}

export interface WatchSite {
  file: string
  line: number
  /** Imported Vue API (`watch`, `watchEffect`, …). */
  name: string
  /** Local binding used at the call site (`w` for `import { watch as w }`). */
  binding: string
  allowed: boolean
  pragmaLine?: number
  pragmaIssue?: string
}

export interface WatchCounts {
  calls: number
  imports: number
}

export interface PragmaUse {
  line: number
  reason: string
  valid: boolean
  used: boolean
}

export interface FileScan {
  sites: WatchSite[]
  imports: number
  pragmas: PragmaUse[]
}

/** Extract `<script>` bodies with their 1-based line offset; plain TS is one block at line 1. */
export function extractScriptBlocks(source: string): ScriptBlock[] {
  const blocks: ScriptBlock[] = []
  for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const contentStart = (match.index ?? 0) + match[0].indexOf('>') + 1
    blocks.push({
      code: match[1] ?? '',
      startLine: source.slice(0, contentStart).split('\n').length,
    })
  }
  return blocks.length > 0 ? blocks : [{ code: source, startLine: 1 }]
}

function reasonOk(reason: string): boolean {
  return reason.replace(/\s/g, '').length >= MIN_REASON
}

function pragmaAt(lines: string[], line: number): { line: number; reason: string } | null {
  for (const candidate of [line, line - 1]) {
    const match = lines[candidate - 1]?.match(PRAGMA)
    if (match) return { line: candidate, reason: (match[1] ?? '').trim() }
  }
  return null
}

export function scanFile(file: string, source: string): FileScan {
  const lines = source.split(/\r?\n/)
  const sites: WatchSite[] = []
  const pragmas: PragmaUse[] = []
  const bindings = new Map<string, string>()
  const namespaces = new Set<string>()
  let imports = 0

  for (const block of extractScriptBlocks(source)) {
    const sourceFile = ts.createSourceFile('file.ts', block.code, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node): void => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === 'vue' &&
        node.importClause &&
        !node.importClause.isTypeOnly
      ) {
        const clause = node.importClause
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          namespaces.add(clause.namedBindings.name.text)
        } else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const element of clause.namedBindings.elements) {
            const imported = (element.propertyName ?? element.name).text
            if (!element.isTypeOnly && WATCH.has(imported)) {
              bindings.set(element.name.text, imported)
              imports++
            }
          }
        }
      }
      if (ts.isCallExpression(node)) {
        const callee = node.expression
        let name: string | null = null
        let binding = ''
        if (ts.isIdentifier(callee) && bindings.has(callee.text)) {
          binding = callee.text
          name = bindings.get(callee.text) ?? null
        } else if (
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          namespaces.has(callee.expression.text) &&
          WATCH.has(callee.name.text)
        ) {
          binding = `${callee.expression.text}.${callee.name.text}`
          name = callee.name.text
        }
        if (name) {
          const { line: astLine } = sourceFile.getLineAndCharacterOfPosition(callee.getStart())
          const line = block.startLine + astLine
          const pragma = pragmaAt(lines, line)
          const valid = pragma !== null && reasonOk(pragma.reason)
          sites.push({
            file,
            line,
            name,
            binding,
            allowed: valid,
            ...(pragma ? { pragmaLine: pragma.line } : {}),
            ...(pragma && !valid
              ? { pragmaIssue: `pragma reason must be at least ${MIN_REASON} non-space characters` }
              : {}),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    for (let index = 0; index < block.code.split('\n').length; index++) {
      const line = block.startLine + index
      const match = lines[line - 1]?.match(PRAGMA)
      if (match) {
        const reason = (match[1] ?? '').trim()
        pragmas.push({ line, reason, valid: reasonOk(reason), used: false })
      }
    }
  }

  for (const site of sites) {
    if (!site.pragmaLine) continue
    const pragma = pragmas.find((entry) => entry.line === site.pragmaLine)
    if (pragma) {
      pragma.used = true
      pragma.valid = site.allowed
    }
  }
  return { sites, imports, pragmas }
}

/** Every Vue watch-family call site in `source`, `file` used as the reported path. */
export function findWatchSites(file: string, source: string): WatchSite[] {
  return scanFile(file, source).sites
}
