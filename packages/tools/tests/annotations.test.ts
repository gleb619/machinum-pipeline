import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { annotationOf, annotationsOf, resetAnnotationRegistry } from '@mt/core'
import ts from 'typescript'
import { beforeEach, describe, expect, it } from 'vitest'
import * as tools from '../src/index.js'
import { TOOL_CATEGORIES } from '../src/index.js'

const TOOL_SOURCE_DIR = fileURLToPath(new URL('../src', import.meta.url))
const TOOL_ID_PATTERN = /^TL\d{3,}$/

interface ToolShape {
  readonly invoke: (...args: unknown[]) => unknown
  readonly name: string
  readonly version: string
}

function isToolShape(value: unknown): value is ToolShape {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const record = value as Record<string, unknown>
  return (
    typeof record.invoke === 'function' &&
    typeof record.name === 'string' &&
    typeof record.version === 'string'
  )
}

function collectToolExports(): Array<[string, ToolShape]> {
  const found: Array<[string, ToolShape]> = []
  for (const [exportName, value] of Object.entries(tools)) {
    if (isToolShape(value)) {
      found.push([exportName, value])
    }
  }
  return found
}

function exportedToolIds(): Set<string> {
  const ids = new Set<string>()
  for (const [, value] of collectToolExports()) {
    const annotation = annotationOf(value, 'tool')
    if (annotation) {
      ids.add(annotation.id)
    }
  }
  return ids
}

/**
 * TL ids reachable from the package exports: tool objects plus the exported factory functions
 * that carry the annotation of the tool they create.
 */
function exportedAnnotatedToolIds(): Set<string> {
  const ids = new Set<string>()
  for (const value of Object.values(tools)) {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) continue
    const annotation = annotationOf(value, 'tool')
    if (annotation) {
      ids.add(annotation.id)
    }
  }
  return ids
}

interface DeclaredToolIds {
  /** Every TL id passed to a `tool(...)` annotation anywhere in the sources. */
  readonly all: ReadonlySet<string>
  /** TL ids whose annotation call sits outside every function body (module scope). */
  readonly moduleScope: ReadonlySet<string>
}

function toolSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...toolSourceFiles(path))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      files.push(path)
    }
  }
  return files
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  )
}

function isInsideFunction(node: ts.Node): boolean {
  for (let parent: ts.Node | undefined = node.parent; parent; parent = parent.parent) {
    if (isFunctionLike(parent)) {
      return true
    }
  }
  return false
}

/**
 * The id of an annotation call: a TL literal that is the first argument of `tool(...)` or of
 * an annotation helper such as `proofreadAnnotations(...)`.
 */
function annotationCallId(node: ts.CallExpression): string | undefined {
  if (!ts.isIdentifier(node.expression)) {
    return undefined
  }
  const callee = node.expression.text
  if (callee !== 'tool' && !callee.endsWith('Annotations')) {
    return undefined
  }
  const first = node.arguments[0]
  if (!first || !ts.isStringLiteral(first) || !TOOL_ID_PATTERN.test(first.text)) {
    return undefined
  }
  return first.text
}

function collectDeclaredToolIds(): DeclaredToolIds {
  const all = new Set<string>()
  const moduleScope = new Set<string>()
  for (const file of toolSourceFiles(TOOL_SOURCE_DIR)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf-8'),
      ts.ScriptTarget.Latest,
      true,
    )
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const id = annotationCallId(node)
        if (id !== undefined) {
          all.add(id)
          if (!isInsideFunction(node)) {
            moduleScope.add(id)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return { all, moduleScope }
}

describe('tool annotations', () => {
  beforeEach(() => {
    resetAnnotationRegistry()
  })

  it('declares a TL annotation id in the sources for every exported tool', () => {
    const { all } = collectDeclaredToolIds()
    const undeclared = [...exportedToolIds()].filter((id) => !all.has(id)).sort()
    expect(
      undeclared,
      `exported tools whose TL id is not declared in packages/tools/src: ${undeclared.join(', ')}`,
    ).toEqual([])
  })

  it('exports an annotated tool or factory for every TL id declared at module scope', () => {
    const { moduleScope } = collectDeclaredToolIds()
    const exported = exportedAnnotatedToolIds()
    const orphaned = [...moduleScope].filter((id) => !exported.has(id)).sort()
    expect(
      orphaned,
      `TL ids declared at module scope without an exported tool or factory: ${orphaned.join(', ')}`,
    ).toEqual([])
  })

  it('annotates every tool-shaped export with a valid TL annotation', () => {
    for (const [exportName, value] of collectToolExports()) {
      const annotation = annotationOf(value, 'tool')
      expect(
        annotation,
        `${exportName}: missing @mt/core 'tool' annotation (expected tool('TL###', ...) on the exported value)`,
      ).toBeDefined()
      if (!annotation) {
        continue
      }

      expect(
        annotation.id,
        `${exportName}: tool annotation id '${annotation.id}' does not match /^TL\\d{3,}$/`,
      ).toMatch(/^TL\d{3,}$/)

      for (const ref of annotation.refs) {
        expect(
          ref,
          `${exportName}: tool annotation '${annotation.id}' ref '${ref}' does not match /^UC\\d{3}$/`,
        ).toMatch(/^UC\d{3}$/)
      }

      if (annotation.name !== undefined) {
        expect(
          annotation.name,
          `${exportName}: tool annotation name '${annotation.name}' does not equal tool name '${value.name}'`,
        ).toBe(value.name)
      }

      const useCaseAnnotation = annotationOf(value, 'useCase')
      if (useCaseAnnotation) {
        expect(
          annotation.refs,
          `${exportName}: useCase annotation '${useCaseAnnotation.id}' is not included in tool annotation '${annotation.id}' refs [${annotation.refs.join(', ')}]`,
        ).toContain(useCaseAnnotation.id)
      }
    }
  })

  it('annotates every tool-shaped export with exactly one valid category', () => {
    const categorySet = new Set<string>(TOOL_CATEGORIES)
    for (const [exportName, value] of collectToolExports()) {
      const categories = annotationsOf(value).filter((annotation) => annotation.kind === 'category')
      expect(
        categories.length,
        `${exportName}: expected exactly one 'category' annotation, got ${categories.length}`,
      ).toBe(1)

      const annotation = annotationOf(value, 'category')
      if (!annotation) {
        continue
      }

      expect(
        annotation.categories.length,
        `${exportName}: category annotation must list at least one category`,
      ).toBeGreaterThan(0)

      for (const name of annotation.categories) {
        expect(
          name,
          `${exportName}: category '${name}' does not match /^[a-z][a-z0-9-]*$/`,
        ).toMatch(/^[a-z][a-z0-9-]*$/)
        expect(
          categorySet.has(name),
          `${exportName}: category '${name}' is not in TOOL_CATEGORIES (${TOOL_CATEGORIES.join(', ')})`,
        ).toBe(true)
      }
    }
  })

  it('uses TL ids uniquely across distinct tool objects (aliases share one object/id)', () => {
    const byId = new Map<string, Array<{ exportName: string; value: ToolShape }>>()
    for (const [exportName, value] of collectToolExports()) {
      const annotation = annotationOf(value, 'tool')
      if (!annotation) {
        // reported by the annotation test above
        continue
      }
      const group = byId.get(annotation.id) ?? []
      group.push({ exportName, value })
      byId.set(annotation.id, group)
    }

    const duplicates: string[] = []
    for (const [id, group] of byId) {
      const distinctObjects = new Set(group.map((entry) => entry.value))
      if (distinctObjects.size > 1) {
        const names = group.map((entry) => entry.exportName).join(', ')
        duplicates.push(`${id} (${names})`)
      }
    }

    expect(duplicates, `TL ids shared by distinct tool objects: ${duplicates.join('; ')}`).toEqual(
      [],
    )
  })
})
