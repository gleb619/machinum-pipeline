import { describe, expect, it } from 'vitest'
import { REGISTRY_STUBS } from './registry-content'

describe('REGISTRY_STUBS', () => {
  it('covers the registry screens with distinct kanban tasks', () => {
    const entries = Object.entries(REGISTRY_STUBS)
    expect(entries.map(([name]) => name)).toEqual([
      'tools',
      'waypoints',
      'filters',
      'annotations',
      'vault',
      'skill',
      'mcp',
    ])
    expect(entries.map(([, stub]) => stub.taskId)).toEqual([
      'T376',
      'T377',
      'T378',
      'T404',
      'T379',
      'T380',
      'T381',
    ])
  })

  it('gives every stub a summary and at least one bullet', () => {
    for (const stub of Object.values(REGISTRY_STUBS)) {
      expect(stub.summary.length).toBeGreaterThan(0)
      expect(stub.bullets.length).toBeGreaterThan(0)
    }
  })
})
