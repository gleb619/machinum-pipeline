import { describe, expect, it } from 'vitest'
import { MT_CORE_TYPINGS, MT_CORE_TYPING_FILE } from './editor-typings'

describe('Monaco extra lib for @mt/core', () => {
  it('declares definePipeline with the DSL chain so completion works offline', () => {
    expect(MT_CORE_TYPINGS).toContain("declare module '@mt/core'")
    expect(MT_CORE_TYPINGS).toContain('export function definePipeline')
    expect(MT_CORE_TYPINGS).toContain('PipelineBuilder')
    for (const method of ['from', 'flatMap', 'tap', 'use', 'subflow', 'fork', 'to']) {
      expect(MT_CORE_TYPINGS).toMatch(new RegExp(`\\b${method}(?:<[^>]*>)?\\(`))
    }
  })

  it('uses a virtual file path, never a network URL', () => {
    expect(MT_CORE_TYPING_FILE).toBe('file:///node_modules/@mt/core/index.d.ts')
    expect(MT_CORE_TYPING_FILE).not.toMatch(/^https?:/)
  })
})
