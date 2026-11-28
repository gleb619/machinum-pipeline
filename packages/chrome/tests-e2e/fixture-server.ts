import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * Fixture page + HTTP-source stub for the extension e2e.
 *
 * The stub mirrors the admin API the extension posts to
 * (`packages/webui/server/routes/api/runs/[id]/items.ts`): `POST /api/runs/:runId/items`,
 * JSON body, 201 with `{ received: true }`. It records bodies instead of appending
 * envelopes to `events.jsonl`, so the test can assert what a real run would have received.
 */

export const CHAPTER_TITLE = 'Chapter 7: The Long Winter'
export const CHAPTER_PARAGRAPHS = [
  'The first snow of the season closed the pass before the herders saw it coming.',
  'By morning the village had forgotten the summer, and only the ledger kept its dates.',
]

/** Recorded `POST /api/runs/:runId/items` call, in arrival order. */
export interface RecordedPost {
  runId: string
  raw: string
  item: { title?: string; url?: string; content?: string }
}

/** One `input` event the fixture editors logged (`window.__mtEvents`). */
export interface EditorEvent {
  editor: string
  inputType: string | null
  trusted: boolean
}

export interface FixtureServer {
  /** Origin of the stub, e.g. `http://127.0.0.1:41337` — also the fixture page origin. */
  origin: string
  /** Fixture page URL the extension scrapes and types into. */
  pageUrl: string
  posts: RecordedPost[]
  close(): Promise<void>
}

/**
 * Chapter DOM plus the two editor kinds UC043 has to drive: a `<textarea>` (the `.value`
 * path) and a `contenteditable` host (T198). Every `input` event is logged into
 * `#event-log` so the test can see that the editor was notified, not just filled.
 */
function fixtureHtml(): string {
  const paragraphs = CHAPTER_PARAGRAPHS.map((line) => `<p>${line}</p>`).join('\n      ')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${CHAPTER_TITLE}</title>
  </head>
  <body>
    <article id="chapter">
      <h1>${CHAPTER_TITLE}</h1>
      ${paragraphs}
    </article>
    <section id="editors">
      <textarea id="editor-textarea" data-editor="textarea" rows="4"></textarea>
      <div id="editor-ce" data-editor="contenteditable" contenteditable="true"><p>placeholder</p></div>
      <div id="not-an-editor" data-editor="none"><p>plain text, not editable</p></div>
    </section>
    <pre id="event-log"></pre>
    <script>
      window.__mtEvents = []
      for (const el of document.querySelectorAll('[data-editor]')) {
        el.addEventListener('input', (event) => {
          window.__mtEvents.push({
            editor: el.dataset.editor,
            inputType: event.inputType ?? null,
            trusted: event.isTrusted,
          })
          document.querySelector('#event-log').textContent = JSON.stringify(window.__mtEvents)
        })
      }
    </script>
  </body>
</html>
`
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const posts: RecordedPost[] = []
  const html = fixtureHtml()

  const server: Server = createServer((request, response) => {
    // CORS headers so the POST works whether Chrome applies the host-permission bypass or not.
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Access-Control-Allow-Headers', 'content-type')
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')

    const runMatch = /^\/api\/runs\/([^/]+)\/items$/.exec(request.url ?? '')

    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method === 'GET' && (request.url === '/' || request.url === '/chapter')) {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      response.end(html)
      return
    }
    if (request.method === 'POST' && runMatch?.[1]) {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf-8')
        let item: RecordedPost['item'] = {}
        try {
          item = JSON.parse(raw) as RecordedPost['item']
        } catch {
          item = {}
        }
        posts.push({ runId: runMatch[1] as string, raw, item })
        response.writeHead(201, { 'Content-Type': 'application/json' })
        response.end('{"received":true}')
      })
      return
    }

    response.writeHead(404, { 'Content-Type': 'text/plain' })
    response.end('not found')
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address() as AddressInfo | null
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('chrome e2e: the fixture server did not bind a loopback port')
  }

  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    pageUrl: `${origin}/chapter`,
    posts,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
