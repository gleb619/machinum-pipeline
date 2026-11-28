import { describe, expect, it } from 'vitest'
import { registerEmbeddedModules } from '../src/embed.js'
import * as filters from '../src/filters.js'
import * as root from '../src/index.js'
import * as plugins from '../src/plugins.js'
import * as tools from '../src/tools.js'
import * as waypoint from '../src/waypoint.js'

describe('mt umbrella exports', () => {
  it('root exposes core DSL and Runner', () => {
    expect(typeof root.definePipeline).toBe('function')
    expect(typeof root.defineTool).toBe('function')
    expect(typeof root.Runner).toBe('function')
  })

  it('mt/tools exposes chapter tools', () => {
    expect(tools.chapterDoc).toBeDefined()
    expect(tools.tokenCounter).toBeDefined()
  })

  // chapter-doc's `instanceof Chapter` check needs `Chapter` to be a runtime value of the same
  // class the umbrella root exports; a type-only or tree-shaken re-export makes the compiled
  // `mt` binary die with `ReferenceError: Chapter is not defined`.
  it('root exports Chapter as a runtime class the tools recognise', () => {
    expect(typeof root.Chapter).toBe('function')
    const chapter = new root.Chapter({
      id: 'exports-guard',
      meta: { bookId: 'exports-guard' },
      text: '# Guard\n\nBody text.',
    })
    expect(tools.toChapterBody(chapter)).toBe('Body text.')
  })

  it('mt/waypoint exposes sources/targets', () => {
    expect(typeof waypoint.createJsonlSource).toBe('function')
    expect(typeof waypoint.createMdTarget).toBe('function')
    expect(typeof waypoint.createEntityBufferSource).toBe('function')
  })

  it('mt/filters exposes the builtin filters and registers them on import', () => {
    expect(filters.minLength.name).toBe('min-length')
    expect(filters.BUILTIN_FILTERS.length).toBeGreaterThan(0)
    expect(root.filters.has('min-length')).toBe(true)
  })

  it('mt/plugins exposes the optional secret backends', () => {
    expect(typeof plugins.resolveVltValue).toBe('function')
    expect(typeof plugins.resolveKeepassValue).toBe('function')
  })

  it('the root entry registers the vlt:/keepass: resolvers of @mt/plugins', () => {
    expect(root.registeredSecretPrefixes().sort()).toEqual(['keepass:', 'vlt:'])
  })

  it('ladder entity buffer schemes are bidirectional (source reads, target publishes)', () => {
    for (const scheme of ['chapters', 'paragraphs', 'chunks', 'tokens', 'lines', 'words']) {
      expect(root.registry.resolveSource(`${scheme}://`)).toHaveProperty('start')
      expect(root.registry.resolveTarget(`${scheme}://`)).toHaveProperty('write')
      expect(root.registry.hasBufferWriter(scheme)).toBe(true)
    }
    expect(root.registry.hasSource('temp')).toBe(false)
    expect(root.registry.hasTarget('temp')).toBe(false)
  })

  it('mem:// is a bidirectional alias of ephemeral://', () => {
    expect(root.registry.hasSource('mem')).toBe(true)
    expect(root.registry.hasTarget('mem')).toBe(true)
    expect(root.registry.hasSource('ephemeral')).toBe(true)
  })

  it('embedded-module registration is a no-op outside Bun', () => {
    expect(registerEmbeddedModules()).toBe(
      typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined',
    )
  })
})
