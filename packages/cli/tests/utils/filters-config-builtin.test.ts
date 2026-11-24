import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveFilter } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  registerConfiguredFilters,
  resetConfiguredFilterCache,
} from '../../src/utils/filters-config.js'

// No `resetFilterRegistry()` here: the shim's `@mt/filters` side-effect import must supply the
// builtin set, exactly as in a real `mt run`. A registry reset would erase it for good (ESM caches
// the module and its registration side effect).
describe('mt.json builtin bindings resolve against @mt/filters', () => {
  let root: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mt-filters-builtin-'))
  })

  afterAll(async () => {
    resetConfiguredFilterCache()
    await rm(root, { recursive: true, force: true })
  })

  it('binds a builtin name registered by the CLI shim', async () => {
    await writeFile(
      join(root, 'mt.json'),
      JSON.stringify({ filters: { short: { kind: 'builtin', use: 'min-length', n: 5 } } }),
      'utf-8',
    )

    await expect(registerConfiguredFilters(root)).resolves.toEqual(['short'])

    const resolved = resolveFilter('filter://short')
    expect(resolved.filter.name).toBe('min-length')
    expect(resolved.params).toEqual({ n: 5 })
  })
})
