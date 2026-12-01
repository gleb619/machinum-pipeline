import { describe, expect, it } from 'vitest'

import { stripMountPrefix } from './dev-mount-prefix'

/**
 * Dev-server `/mt` handling (T513). The gateway strips the prefix before proxying, but a direct
 * probe of Vite (`:7820/mt/manifest.webmanifest`) must serve the manifest, not the SPA document.
 */
describe('stripMountPrefix', () => {
  it('maps the mount root to the document', () => {
    expect(stripMountPrefix('/mt')).toBe('/')
    expect(stripMountPrefix('/mt/')).toBe('/')
    expect(stripMountPrefix('/mt?project=demo')).toBe('/?project=demo')
  })

  it('strips the prefix from public assets and the dev module graph', () => {
    expect(stripMountPrefix('/mt/manifest.webmanifest')).toBe('/manifest.webmanifest')
    expect(stripMountPrefix('/mt/offline-sw.js')).toBe('/offline-sw.js')
    expect(stripMountPrefix('/mt/icons/icon-192.png')).toBe('/icons/icon-192.png')
    expect(stripMountPrefix('/mt/src/main.ts')).toBe('/src/main.ts')
    expect(stripMountPrefix('/mt/@vite/client')).toBe('/@vite/client')
  })

  it('keeps query strings and the API proxy path intact', () => {
    expect(stripMountPrefix('/mt/api/health?probe=1')).toBe('/api/health?probe=1')
  })

  it('leaves unprefixed routes and near misses alone', () => {
    expect(stripMountPrefix('/manifest.webmanifest')).toBe('/manifest.webmanifest')
    expect(stripMountPrefix('/mtx/manifest.webmanifest')).toBe('/mtx/manifest.webmanifest')
    expect(stripMountPrefix('/src/main.ts')).toBe('/src/main.ts')
  })

  it('never rewrites the HMR WebSocket path', () => {
    expect(stripMountPrefix('/mt/', true)).toBe('/mt/')
  })
})
