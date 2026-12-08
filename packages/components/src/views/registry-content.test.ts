import { describe, expect, it } from 'vitest'
import {
  VIEW_NAMES,
  VIEW_TITLES,
  parseHash,
  tabFromId,
  tabToHash,
  viewNameFromId,
  viewTab,
} from '../workspace/routes'
import { REGISTRY_STUBS } from './registry-content'

describe('REGISTRY_STUBS', () => {
  it('covers the registry screens with distinct kanban tasks', () => {
    const entries = Object.entries(REGISTRY_STUBS)
    expect(entries.map(([name]) => name)).toEqual([
      'tools',
      'filters',
      'annotations',
      'vault',
      'skill',
      'mcp',
    ])
    expect(entries.map(([, stub]) => stub.taskId)).toEqual([
      'T376',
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

  it('marks only the implemented registry screens as live (T376, T378, T379, T380, T381, T404)', () => {
    const live = Object.entries(REGISTRY_STUBS)
      .filter(([, stub]) => stub.live === true)
      .map(([name]) => name)
    expect(live).toEqual(['tools', 'filters', 'annotations', 'vault', 'skill', 'mcp'])
  })
})

describe('Lab view', () => {
  it('is a title, a parsable route and a persisted tab', () => {
    expect(VIEW_TITLES.lab).toBe('Lab')
    expect(parseHash('#/lab')).toEqual(viewTab('lab'))
    expect(viewNameFromId('view:lab')).toBe('lab')
    expect(tabToHash(viewTab('lab'))).toBe('#/lab')
    expect(tabFromId('view:lab')).toEqual(viewTab('lab'))
  })

  it('stays out of the settings sidebar-panel picker', () => {
    expect(VIEW_NAMES).not.toContain('lab')
  })
})
