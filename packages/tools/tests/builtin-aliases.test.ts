import { listToolAliases } from '@mt/core'
import { describe, expect, it } from 'vitest'
import { BUILTIN_TOOL_ALIASES } from '../src/builtin-aliases.js'
import { contextShrink } from '../src/core/llm-context.js'

describe('builtin tool aliases', () => {
  it('declares context-shrink in the single source-of-truth table', () => {
    const target = BUILTIN_TOOL_ALIASES['context-shrink']
    expect(target?.name).toBe(contextShrink.name)
  })

  it('registers every declared alias when the module is imported', () => {
    const registered = new Set(listToolAliases().map((entry) => entry.alias))
    for (const alias of Object.keys(BUILTIN_TOOL_ALIASES)) {
      expect(registered.has(alias), `${alias} should be registered`).toBe(true)
    }
  })
})
