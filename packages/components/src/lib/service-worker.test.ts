import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { renderServiceWorker } from './sw-build'

const TEMPLATE = readFileSync(new URL('../../sw/service-worker.js', import.meta.url), 'utf8')

interface FakeRequest {
  url: string
  method: string
  mode?: string
}

type RequestLike = FakeRequest | Request | string

interface SwEvent {
  request?: FakeRequest
  waitUntil(promise: Promise<unknown>): void
  respondWith(response: Promise<Response>): void
}

type Listener = (event: SwEvent) => void

function urlOf(input: RequestLike): string {
  return typeof input === 'string' ? input : input.url
}

/** Minimal Cache Storage: enough for `addAll`, `put`, `match`, `keys`, `delete`. */
class FakeCaches {
  readonly stores = new Map<string, Map<string, Response>>()

  private store(name: string): Map<string, Response> {
    const existing = this.stores.get(name)
    if (existing) return existing
    const created = new Map<string, Response>()
    this.stores.set(name, created)
    return created
  }

  async open(name: string) {
    const store = this.store(name)
    const network = this.network
    return {
      async addAll(urls: readonly string[]): Promise<void> {
        for (const url of urls) {
          const response = await network(url)
          if (!response.ok) throw new Error(`precache ${url} failed with ${response.status}`)
          store.set(url, response.clone())
        }
      },
      async put(request: RequestLike, response: Response): Promise<void> {
        store.set(urlOf(request), response.clone())
      },
      async match(request: RequestLike): Promise<Response | undefined> {
        return store.get(urlOf(request))?.clone()
      },
    }
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()]
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name)
  }

  network: (input: RequestLike) => Promise<Response> = async () =>
    new Response('unexpected network call', { status: 500 })
}

const BODIES: Record<string, { body: string; type: string }> = {
  'http://localhost/mt/': { body: 'shell', type: 'text/html' },
  'http://localhost/mt/index.html': { body: 'shell', type: 'text/html' },
  'http://localhost/mt/assets/index-abc.js': { body: 'entry', type: 'text/javascript' },
  'http://localhost/mt/assets/editor.worker-ghi.js': { body: 'worker', type: 'text/javascript' },
  'http://localhost/api/runs': { body: '[{"id":"r1"}]', type: 'application/json' },
  'http://localhost/api/live/events': { body: 'event: started', type: 'text/event-stream' },
}

interface Harness {
  caches: FakeCaches
  dispatch(type: string, request?: FakeRequest): Promise<Response | undefined>
  online(value: boolean): void
}

function loadWorker(location: string, precache: readonly string[]): Harness {
  const caches = new FakeCaches()
  let online = true
  caches.network = async (input) => {
    if (!online) throw new TypeError('offline')
    const entry = BODIES[urlOf(input)]
    if (entry === undefined) return new Response('not found', { status: 404 })
    return new Response(entry.body, { status: 200, headers: { 'content-type': entry.type } })
  }

  const listeners = new Map<string, Listener[]>()
  const self = {
    location: new URL(location),
    addEventListener(type: string, listener: Listener): void {
      const list = listeners.get(type) ?? []
      list.push(listener)
      listeners.set(type, list)
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  }

  const source = renderServiceWorker(TEMPLATE, { version: '0123456789ab', precache })
  runInContext(
    source,
    createContext({
      self,
      caches,
      fetch: (input: RequestLike) => caches.network(input),
      URL,
      Request,
      Response,
      Headers,
    }),
  )

  async function dispatch(type: string, request?: FakeRequest): Promise<Response | undefined> {
    const waits: Promise<unknown>[] = []
    let response: Promise<Response> | undefined
    const event: SwEvent = {
      request,
      waitUntil: (promise) => waits.push(promise),
      respondWith: (promise) => {
        response = promise
      },
    }
    for (const listener of listeners.get(type) ?? []) listener(event)
    await Promise.all(waits)
    return response === undefined ? undefined : await response
  }

  return {
    caches,
    dispatch,
    online(value: boolean) {
      online = value
    },
  }
}

const PRECACHE = ['', 'index.html', 'assets/index-abc.js', 'assets/editor.worker-ghi.js'] as const

describe('service worker (simulated offline)', () => {
  it('precaches the shell, hashed assets and Monaco worker under /mt', async () => {
    const worker = loadWorker('http://localhost/mt/sw.js', PRECACHE)
    await worker.dispatch('install')
    expect([...(worker.caches.stores.get('mt-shell-0123456789ab')?.keys() ?? [])].sort()).toEqual([
      'http://localhost/mt/',
      'http://localhost/mt/assets/editor.worker-ghi.js',
      'http://localhost/mt/assets/index-abc.js',
      'http://localhost/mt/index.html',
    ])
  })

  it('serves deep links and static assets from cache with the network off', async () => {
    const worker = loadWorker('http://localhost/mt/sw.js', PRECACHE)
    await worker.dispatch('install')
    worker.online(false)

    const page = await worker.dispatch('fetch', {
      url: 'http://localhost/mt/p/demo/',
      method: 'GET',
      mode: 'navigate',
    })
    expect(page?.status).toBe(200)
    expect(await page?.text()).toBe('shell')

    const asset = await worker.dispatch('fetch', {
      url: 'http://localhost/mt/assets/editor.worker-ghi.js',
      method: 'GET',
    })
    expect(await asset?.text()).toBe('worker')
  })

  it('serves the last good API lists offline and never caches streams', async () => {
    const worker = loadWorker('http://localhost/mt/sw.js', PRECACHE)
    await worker.dispatch('install')

    const online = await worker.dispatch('fetch', {
      url: 'http://localhost/api/runs',
      method: 'GET',
    })
    expect(await online?.text()).toBe('[{"id":"r1"}]')

    worker.online(false)
    const offline = await worker.dispatch('fetch', {
      url: 'http://localhost/api/runs',
      method: 'GET',
    })
    expect(await offline?.text()).toBe('[{"id":"r1"}]')

    const stream = await worker.dispatch('fetch', {
      url: 'http://localhost/api/live/events',
      method: 'GET',
    })
    expect(stream).toBeUndefined()
  })

  it('deletes older cache versions on activate and ignores writes', async () => {
    const worker = loadWorker('http://localhost/mt/sw.js', PRECACHE)
    await worker.dispatch('install')
    worker.caches.stores.set('mt-shell-old', new Map())
    worker.caches.stores.set('other-cache', new Map())
    await worker.dispatch('activate')
    expect([...worker.caches.stores.keys()].sort()).toEqual([
      'mt-shell-0123456789ab',
      'other-cache',
    ])

    const write = await worker.dispatch('fetch', {
      url: 'http://localhost/api/runs',
      method: 'POST',
    })
    expect(write).toBeUndefined()
  })
})
