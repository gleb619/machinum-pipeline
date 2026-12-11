import { describe, expect, it } from 'vitest'
import {
  MT_CORE_TYPINGS_FALLBACK,
  MT_CORE_TYPING_FILE,
  MT_EDITOR_COMPILER_OPTIONS,
  MT_EDITOR_MODEL_URI,
} from './editor-typings'

describe('Monaco fallback lib for @mt/core', () => {
  it('matches the real DSL shapes so a fallback session does not invent a second API', () => {
    expect(MT_CORE_TYPINGS_FALLBACK).toContain("declare module '@mt/core'")
    // `definePipeline()` takes a config object with `id`, never a bare name string.
    expect(MT_CORE_TYPINGS_FALLBACK).toContain(
      'definePipeline<I = unknown, O = unknown>(config?: { id?: string })',
    )
    for (const method of [
      'from',
      'flatMap',
      'tap',
      'use',
      'subflow',
      'fork',
      'forkSync',
      'to',
      'config',
      'parallel',
    ]) {
      expect(MT_CORE_TYPINGS_FALLBACK).toMatch(new RegExp(`\\b${method}(?:<[^>]*>)?\\(`))
    }
    // `subflow`/`fork` consume pipelines, not URI strings (the drift that broke pipe03).
    expect(MT_CORE_TYPINGS_FALLBACK).toContain('subflow(pipeline: Pipeline<I, unknown>)')
    expect(MT_CORE_TYPINGS_FALLBACK).toContain('fork(...pipelines: readonly Pipeline[])')
    // `flatMap` accepts a sync array or a promise of one (T350).
    expect(MT_CORE_TYPINGS_FALLBACK).toContain('flatMap<R>(fn: (item: I) => R[] | Promise<R[]>)')
    // Tool helpers are contextually typed, so `async invoke(env)` has no implicit any.
    expect(MT_CORE_TYPINGS_FALLBACK).toContain('export function defineTool')
    expect(MT_CORE_TYPINGS_FALLBACK).toContain('export function defineProcess')
  })

  it('declares the shipped packages the samples import', () => {
    for (const pkg of ['@mt/tools', '@mt/waypoint', '@mt/filters']) {
      expect(MT_CORE_TYPINGS_FALLBACK).toContain(`declare module '${pkg}'`)
    }
  })

  it('uses a virtual file path, never a network URL', () => {
    expect(MT_CORE_TYPING_FILE).toBe('file:///node_modules/@mt/core/index.d.ts')
    expect(MT_CORE_TYPING_FILE).not.toMatch(/^https?:/)
    expect(MT_EDITOR_MODEL_URI).toBe('file:///pipelines/current.ts')
  })

  it('mirrors tsconfig.base.json and bridges @mt/* for the TS worker', () => {
    expect(MT_EDITOR_COMPILER_OPTIONS).toMatchObject({
      target: 'ESNext',
      module: 'ESNext',
      moduleResolution: 'NodeJs',
      strict: true,
      noImplicitAny: true,
      skipLibCheck: true,
      allowJs: false,
      types: [],
      baseUrl: 'file:///',
      paths: { '@mt/*': ['node_modules/@mt/*/dist/index.d.ts'] },
    })
  })
})
