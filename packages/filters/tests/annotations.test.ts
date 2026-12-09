import type { Filter } from '@mt/core'
import { annotationOf, listAnnotations, listFilterAliases, listFilters } from '@mt/core'
import { describe, expect, it } from 'vitest'
import type { BuiltinFilterAliasDefinition, BuiltinFilterDefinition } from '../src/index.js'
import { BUILTIN_FILTERS, BUILTIN_FILTER_ALIASES } from '../src/index.js'

const FT_PATTERN = /^FT\d{3,}$/

type BuiltinDefinition = BuiltinFilterDefinition | BuiltinFilterAliasDefinition

/** Builtins always carry an FT id on the attached `filter` annotation. */
function ftIdOf(definition: BuiltinDefinition): string {
  const annotation = annotationOf(definition, 'filter')
  if (annotation === undefined) {
    throw new Error(`${definition.uri} has no filter annotation`)
  }
  return annotation.id
}

describe('builtin filter annotations', () => {
  it('registers every builtin in the filter registry', () => {
    const names = listFilters().map((entry) => entry.name)
    for (const definition of BUILTIN_FILTERS) {
      expect(names, `${definition.uri} should be registered`).toContain(definition.name)
      expect(definition.filter).toBeInstanceOf(Object)
      expect(Object.isFrozen(definition.filter)).toBe(true)
    }
  })

  it('annotates every builtin exactly once with an FT id', () => {
    for (const definition of BUILTIN_FILTERS) {
      const annotations = listAnnotations('filter').filter(
        (record) => record.targetName === definition.name,
      )
      expect(annotations, `${definition.name} should have one filter annotation`).toHaveLength(1)
      const annotation = annotationOf(definition, 'filter')
      expect(annotation?.id).toBe(ftIdOf(definition))
      expect(annotation?.id).toMatch(FT_PATTERN)
      expect(annotation?.name).toBe(definition.name)
      expect(annotation?.description).toBe(definition.filter.description)
      expect(annotation?.refs).toEqual([definition.uri])
    }
  })

  it('uses unique ids matching the FT### namespace', () => {
    const ids = [...BUILTIN_FILTERS, ...BUILTIN_FILTER_ALIASES].map((definition) =>
      ftIdOf(definition),
    )
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(id, `${id} should match FT###`).toMatch(FT_PATTERN)
    }
  })

  it('keeps the definition name and uri aligned with the registry entry', () => {
    for (const definition of BUILTIN_FILTERS) {
      const entry = definition.filter as Filter
      expect(entry.name).toBe(definition.name)
      expect(definition.uri).toBe(`filter://${definition.name}`)
    }
  })

  it('registers every builtin alias and annotates it once with an FT id', () => {
    const registered = listFilterAliases().map((entry) => entry.alias)
    for (const definition of BUILTIN_FILTER_ALIASES) {
      expect(registered, `${definition.uri} should be registered`).toContain(definition.alias)
      expect(definition.uri).toBe(`filter://${definition.alias}`)
      expect(definition.entry.target).toBe(definition.target)
      const annotations = listAnnotations('filter').filter(
        (record) => record.targetName === definition.alias,
      )
      expect(annotations, `${definition.alias} should have one filter annotation`).toHaveLength(1)
      const annotation = annotationOf(definition, 'filter')
      expect(annotation?.id).toBe(ftIdOf(definition))
      expect(annotation?.refs).toEqual([definition.target])
    }
  })
})
