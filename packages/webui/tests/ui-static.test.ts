import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../server/standalone.js'

/**
 * Static PWA assets (`server/standalone.ts` MIME map, T398). Chrome only accepts a manifest whose
 * Content-Type is JSON, and the tunnelstack `/mt` gateway rewrites the manifest only when the type
 * says `manifest`/`json` — so `application/octet-stream` silently kills installability. The SPA
 * fallback must not swallow the extensionless-looking names either.
 */
describe('static PWA assets', () => {
  let dir: string
  let cwd: string
  let handle: BackendHandle
  let previousToken: string | undefined
  /** The manifest the UI actually ships (webui tests already reach sibling packages by path). */
  const sourceManifest = resolve(
    process.cwd(),
    '..',
    'components',
    'public',
    'manifest.webmanifest',
  )

  beforeAll(async () => {
    previousToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    cwd = process.cwd()
    dir = await mkdtemp(join(tmpdir(), 'mt-ui-'))
    await mkdir(join(dir, 'icons'), { recursive: true })
    await writeFile(join(dir, 'index.html'), '<div id="app"></div>')
    await writeFile(join(dir, 'offline-sw.js'), 'self.addEventListener("install", () => {})')
    await writeFile(join(dir, 'icons', 'icon-192.png'), 'not really a png')
    await writeFile(join(dir, 'manifest.webmanifest'), await readFile(sourceManifest, 'utf8'))
    process.chdir(dir)
    handle = await startBackend({ port: 0, host: '127.0.0.1', uiDir: dir })
  })

  afterAll(async () => {
    await handle.close()
    process.chdir(cwd)
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    await rm(dir, { recursive: true, force: true })
  })

  function typeOf(contentType: string | null): string {
    return (contentType ?? '').split(';')[0] ?? ''
  }

  it('serves the manifest as a manifest, not the SPA fallback', async () => {
    const res = await fetch(`${handle.url}/manifest.webmanifest`)
    expect(res.status).toBe(200)
    expect(typeOf(res.headers.get('content-type'))).toBe('application/manifest+json')
    const body = await res.text()
    expect(body.startsWith('{')).toBe(true)
    expect(JSON.parse(body).display).toBe('standalone')
  })

  it('serves the service worker as a script', async () => {
    const res = await fetch(`${handle.url}/offline-sw.js`)
    expect(res.status).toBe(200)
    expect(typeOf(res.headers.get('content-type'))).toBe('text/javascript')
  })

  it('serves icons and keeps HEAD working', async () => {
    const get = await fetch(`${handle.url}/icons/icon-192.png`)
    expect(typeOf(get.headers.get('content-type'))).toBe('image/png')
    const head = await fetch(`${handle.url}/manifest.webmanifest`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(typeOf(head.headers.get('content-type'))).toBe('application/manifest+json')
    expect(await head.text()).toBe('')
  })

  it('still falls back to the document for an extensionless route', async () => {
    const res = await fetch(`${handle.url}/pipelines`)
    expect(typeOf(res.headers.get('content-type'))).toBe('text/html')
    expect(await res.text()).toContain('id="app"')
  })

  it('leaves a missing asset a 404 instead of the document', async () => {
    expect((await fetch(`${handle.url}/icons/nope.png`)).status).toBe(404)
    expect((await fetch(`${handle.url}/missing.webmanifest`)).status).toBe(404)
  })
})
