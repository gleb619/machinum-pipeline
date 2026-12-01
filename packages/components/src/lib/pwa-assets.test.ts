import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * PWA asset guard (T398): the manifest must stay installable and every path it names must exist
 * and be root-absolute, because the tunnelstack `/mt` gateway only prefixes root-absolute
 * `href`/`src` (HTML) and `start_url`/`scope`/`src` (manifest). A relative path would silently
 * resolve against the project route (`/mt/p/<id>/`) instead of the mount.
 *
 * The `dist/` block skips when no build exists — `pnpm --filter @mt/components build` produces it,
 * and that is the tree `mt serve` and the single-file binary ship.
 */
const packageRoot = resolve(process.cwd())
const publicDir = join(packageRoot, 'public')
const distDir = join(packageRoot, 'dist')
const manifestPath = join(publicDir, 'manifest.webmanifest')

interface ManifestIcon {
  src: string
  sizes: string
  type: string
  purpose?: string
}

interface Manifest {
  name: string
  short_name: string
  start_url: string
  scope: string
  display: string
  theme_color: string
  background_color: string
  icons: ManifestIcon[]
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest

/** PNG width/height live in the IHDR chunk, big-endian at byte 16. */
function pngSize(path: string): { width: number; height: number } | null {
  const buf = readFileSync(path)
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!signature.every((byte, index) => buf[index] === byte)) return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

describe('pwa manifest', () => {
  it('carries the installable fields', () => {
    expect(manifest.name.length).toBeGreaterThan(0)
    expect(manifest.short_name.length).toBeLessThanOrEqual(12)
    expect(manifest.display).toBe('standalone')
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/)
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/)
    expect(manifest.start_url).toBe('/')
    expect(manifest.scope).toBe('/')
    expect(manifest.start_url.startsWith(manifest.scope)).toBe(true)
  })

  it('ships a 192 and a 512 icon plus a maskable variant', () => {
    const sizes = manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose ?? 'any'}`)
    expect(sizes).toContain('192x192 any')
    expect(sizes).toContain('512x512 any')
    expect(sizes).toContain('512x512 maskable')
  })

  it('names root-absolute assets that exist in the public dir', () => {
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/'), icon.src).toBe(true)
      expect(existsSync(join(publicDir, icon.src.slice(1))), icon.src).toBe(true)
    }
  })

  it('emits icons at the declared pixel sizes', () => {
    for (const icon of manifest.icons.filter((entry) => entry.type === 'image/png')) {
      const [width, height] = icon.sizes.split('x').map(Number)
      expect(pngSize(join(publicDir, icon.src.slice(1)))).toEqual({ width, height })
    }
  })
})

describe('pwa document', () => {
  const html = readFileSync(join(packageRoot, 'index.html'), 'utf8')

  it('links the manifest and the theme from the document head', () => {
    // `use-credentials` keeps the Authelia session cookie on the manifest fetch: without it the
    // browser requests the manifest without cookies and the tunnel's forward_auth answers with
    // the login document, so Chrome never sees an installable manifest.
    expect(html).toContain(
      '<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />',
    )
    expect(html).toContain(`content="${manifest.theme_color}"`)
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/icon-192.png" />')
  })

  it('names the worker something the /mt gateway forwards', () => {
    // tunnelstack projects/mt/mt_gateway.py answers 404 for the upstream path /sw.js
    expect(existsSync(join(publicDir, 'offline-sw.js'))).toBe(true)
    expect(existsSync(join(publicDir, 'sw.js'))).toBe(false)
  })

  it('keeps the worker free of literals the gateway would rewrite', () => {
    // Its rules prefix a quoted /api, /assets, /src, … or /sw.js; the worker derives every path
    // from its own URL instead, so the bytes it is registered with match the bytes it serves.
    const source = readFileSync(join(publicDir, 'offline-sw.js'), 'utf8')
    const PREFIXABLE = /['"`]\/(api|assets|src|@vite|@fs|@id|node_modules|sw\.js)/
    expect(source).not.toMatch(PREFIXABLE)
  })
})

const built = existsSync(join(distDir, 'index.html'))
const builtSuite = built ? describe : describe.skip

builtSuite('pwa build output', () => {
  it('copies the manifest, worker and icons into the shipped tree', () => {
    expect(existsSync(join(distDir, 'manifest.webmanifest'))).toBe(true)
    expect(existsSync(join(distDir, 'offline-sw.js'))).toBe(true)
    for (const icon of manifest.icons) {
      expect(existsSync(join(distDir, icon.src.slice(1))), icon.src).toBe(true)
    }
  })

  it('keeps the manifest link root-absolute in the built document', () => {
    const builtHtml = readFileSync(join(distDir, 'index.html'), 'utf8')
    expect(builtHtml).toContain('href="/manifest.webmanifest"')
    expect(builtHtml).toContain('crossorigin="use-credentials"')
  })
})
