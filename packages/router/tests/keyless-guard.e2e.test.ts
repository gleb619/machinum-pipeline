import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { type IncomingHttpHeaders, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type RouterHandle, startRouter } from '../server/standalone.js'

/**
 * UC064 + UC065 contract, end to end through the real HTTP server and a fake upstream:
 * keyless clients reach a loopback router, a `MT_ROUTER_HOST` non-loopback bind without
 * `MT_ROUTER_TOKEN` refuses to boot, a configured token gates every non-health `/api` request,
 * and the comparison is constant-time.
 *
 * No OpenRouter traffic: the only upstream is an in-process fake that holds its own key.
 * Host and token come from the environment on purpose — that is the `mt router` path.
 */

const UPSTREAM_KEY = 'fake-upstream-key-123'
const ROUTER_TOKEN = 'fake-router-token-456'

interface ChatBody {
  choices: Array<{ message: { content: string } }>
}

let fake: Server
let upstream: string
let dir: string
let handle: RouterHandle | undefined
let boots = 0
const seen: IncomingHttpHeaders[] = []
const saved = {
  host: process.env.MT_ROUTER_HOST,
  token: process.env.MT_ROUTER_TOKEN,
  mock: process.env.MT_ROUTER_MOCK,
}

function setEnv(
  name: 'MT_ROUTER_HOST' | 'MT_ROUTER_TOKEN' | 'MT_ROUTER_MOCK',
  value: string | undefined,
): void {
  if (value === undefined) {
    delete process.env[name]
  } else process.env[name] = value
}

/** Boot through env only (no host/token overrides), as `mt router` does. */
async function boot(opts: { host: string; token?: string }): Promise<RouterHandle> {
  setEnv('MT_ROUTER_HOST', opts.host)
  setEnv('MT_ROUTER_TOKEN', opts.token)
  setEnv('MT_ROUTER_MOCK', undefined)
  const h = await startRouter({
    port: 0,
    mock: false,
    vault: false,
    logDir: join(dir, `logs-${++boots}`),
    apiKeys: [],
    upstreams: [
      { name: 'fake', kind: 'openai-compat', baseUrl: `${upstream}/v1`, keys: [UPSTREAM_KEY] },
    ],
  })
  handle = h
  return h
}

function post(url: string, model: string, headers: Record<string, string> = {}) {
  return fetch(`${url}/api/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }] }),
  })
}

describe('router guard end to end (keyless client, fake upstream)', () => {
  beforeAll(async () => {
    fake = createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        seen.push(req.headers)
        if (req.url !== '/v1/chat/completions') {
          res.statusCode = 404
          res.end('nope')
          return
        }
        res.setHeader('content-type', 'application/json')
        res.end(
          JSON.stringify({
            id: 'fake-1',
            model: 'model-a',
            choices: [
              { message: { role: 'assistant', content: 'upstream ok' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
          }),
        )
      })
    })
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', () => resolve()))
    upstream = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`
    dir = await mkdtemp(join(tmpdir(), 'mt-router-guard-'))
  })

  beforeEach(() => {
    seen.length = 0
  })

  afterEach(async () => {
    if (handle) await handle.close()
    handle = undefined
  })

  afterAll(async () => {
    setEnv('MT_ROUTER_HOST', saved.host)
    setEnv('MT_ROUTER_TOKEN', saved.token)
    setEnv('MT_ROUTER_MOCK', saved.mock)
    await new Promise<void>((resolve) => fake.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  })

  it('boots on loopback without a token and proxies a keyless client', async () => {
    const h = await boot({ host: '127.0.0.1' })
    expect(h.host).toBe('127.0.0.1')

    const res = await post(h.url, 'fake/model-a')
    expect(res.status).toBe(200)
    expect(((await res.json()) as ChatBody).choices[0]?.message.content).toBe('upstream ok')

    // Client sent no credential; the upstream received the router-held key, never the client's.
    expect(seen.at(-1)?.authorization).toBe(`Bearer ${UPSTREAM_KEY}`)
  })

  it('refuses to boot on MT_ROUTER_HOST=0.0.0.0 when MT_ROUTER_TOKEN is unset', async () => {
    const error = await boot({ host: '0.0.0.0' }).then(
      () => null,
      (err: unknown) => err as Error,
    )
    expect(error).toBeInstanceOf(Error)
    expect(error?.message).toMatch(/Refusing to bind/)
    expect(error?.message).toMatch(/MT_ROUTER_TOKEN/)
    expect(handle).toBeUndefined()
  })

  it('MT_ROUTER_TOKEN: missing and wrong tokens are 401, the right one proxies', async () => {
    const h = await boot({ host: '127.0.0.1', token: ROUTER_TOKEN })

    const missing = await post(h.url, 'fake/model-a')
    expect(missing.status).toBe(401)
    expect(missing.headers.get('www-authenticate')).toBe('Bearer')

    const wrong = await post(h.url, 'fake/model-a', { authorization: 'Bearer not-the-token' })
    expect(wrong.status).toBe(401)
    expect((await fetch(`${h.url}/api/models`)).status).toBe(401)

    // Probe endpoints stay open so health checks work without the secret.
    expect((await fetch(`${h.url}/api/health`)).status).toBe(200)

    const ok = await post(h.url, 'fake/model-a', {
      authorization: `Bearer ${ROUTER_TOKEN}`,
    })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as ChatBody).choices[0]?.message.content).toBe('upstream ok')

    const forwarded = seen.at(-1)
    expect(forwarded?.authorization).toBe(`Bearer ${UPSTREAM_KEY}`)
    expect(JSON.stringify(forwarded)).not.toContain(ROUTER_TOKEN)
  })

  it('compares tokens with node:crypto timingSafeEqual', async () => {
    const src = await readFile(new URL('../server/middleware/auth.ts', import.meta.url), 'utf8')
    expect(src).toContain("import { timingSafeEqual } from 'node:crypto'")
    expect(src).toContain('timingSafeEqual(')
  })
})
