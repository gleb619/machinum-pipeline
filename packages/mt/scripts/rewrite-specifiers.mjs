// Rewrites the `@mt/<pkg>[/sub]` module specifiers of the assembled package to relative paths.
// The TypeScript parser tells a real specifier from the same text inside a string or template
// literal, so generated prose (the skill text) and slot template strings stay byte-identical.
import { basename, dirname, join, relative } from 'node:path'
import ts from 'typescript'

/** Workspace packages the umbrella copies into `dist/<name>/`. */
export const MT_PACKAGES = [
  'common',
  'core',
  'tools',
  'waypoint',
  'filters',
  'plugins',
  'webui',
  'router',
  'mcp',
  'integrations',
  'cli',
]

const SPECIFIER_RE = /^@mt\/([^/]+)(\/.*)?$/

/** Nearest ancestor directory named `dist`; the rewrite target is relative to it. */
function distDirOf(filePath) {
  for (let dir = dirname(filePath); ; dir = dirname(dir)) {
    if (basename(dir) === 'dist') return dir
    if (dirname(dir) === dir) return undefined
  }
}

function targetOf(distDir, name, sub) {
  let target = join(distDir, name, sub === undefined ? 'index.js' : sub.slice(1))
  if (sub !== undefined && !/\.[cm]?js$/.test(target)) target += '.js'
  return target
}

function relativeSpecifier(filePath, distDir, name, sub) {
  const rel = relative(dirname(filePath), targetOf(distDir, name, sub))
  return rel.startsWith('.') ? rel : `./${rel}`
}

/** String literals that are module specifiers (static, re-export, `import()` and its type form). */
function specifierLiterals(sourceFile) {
  const literals = []
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier
      if (specifier !== undefined && ts.isStringLiteral(specifier)) literals.push(specifier)
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)) {
        literals.push(argument.literal)
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0]
      if (argument !== undefined && ts.isStringLiteral(argument)) literals.push(argument)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return literals
}

/**
 * Rewrite every `@mt/<pkg>[/sub]` module specifier in `text` to a path relative to `filePath`.
 * Text outside the specifier positions is untouched.
 */
export function rewriteMtSpecifiers(text, filePath) {
  const distDir = distDirOf(filePath)
  if (distDir === undefined) return text
  const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, false)
  const edits = []
  for (const literal of specifierLiterals(sourceFile)) {
    const match = SPECIFIER_RE.exec(literal.text)
    if (match === null) continue
    const [, name, sub] = match
    if (!MT_PACKAGES.includes(name)) continue
    const start = literal.getStart(sourceFile)
    const quote = text[start] === '"' ? '"' : "'"
    const specifier = relativeSpecifier(filePath, distDir, name, sub)
    edits.push({ start, end: literal.getEnd(), value: `${quote}${specifier}${quote}` })
  }
  edits.sort((a, b) => b.start - a.start)
  let out = text
  for (const edit of edits) {
    out = `${out.slice(0, edit.start)}${edit.value}${out.slice(edit.end)}`
  }
  return out
}
