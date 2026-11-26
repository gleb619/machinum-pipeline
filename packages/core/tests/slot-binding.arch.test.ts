import { describe, expect, it } from 'vitest'
import * as core from '../src/index.js'

describe('mt.json slot auto-binding — architectural contract', () => {
  it('exposes the loader and interpreter helpers through @mt/core', () => {
    expect(typeof core.loadSlotBindings).toBe('function')
    expect(typeof core.parseSlotsConfig).toBe('function')
    expect(typeof core.parseSlotName).toBe('function')
    expect(typeof core.applySlotBinding).toBe('function')
    expect(typeof core.canBindTemplate).toBe('function')
  })

  it('keeps collectPipelines synchronous and plain without bindings', () => {
    expect(typeof core.collectPipelines).toBe('function')
    expect(core.collectPipelines({})).toEqual([])
  })

  it('loadRunnable accepts a projectRoot so servers can bind outside their cwd', () => {
    expect(core.loadRunnable.length).toBeGreaterThanOrEqual(2)
  })
})
