import type { WorkerRunOptions, WorkerSignal } from './types.js'

function normalizeSignal(value: unknown): WorkerSignal | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'number' || typeof record.type !== 'string') return undefined
  if (typeof record.ts !== 'string') return undefined
  return {
    id: record.id,
    type: record.type,
    ts: record.ts,
    ...(typeof record.data === 'object' && record.data !== null
      ? { data: record.data as Record<string, unknown> }
      : {}),
  }
}

function parseSseBlock(block: string): { id?: number; data?: string } {
  let id: number | undefined
  const data: string[] = []
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.startsWith(':')) continue
    if (line.startsWith('id:')) {
      const parsed = Number(line.slice(3).trim())
      if (Number.isSafeInteger(parsed) && parsed >= 0) id = parsed
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart())
    }
  }
  return data.length === 0 ? { id } : { id, data: data.join('\n') }
}

function endpoint(base: string, path: string): string {
  return new URL(path, `${base.replace(/\/+$/, '')}/`).toString()
}

function authHeaders(token: string | undefined): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/** One SSE connection. Returns the last seen signal id; resolves on a clean close. */
export async function consumeSignalStream(
  options: WorkerRunOptions,
  workerId: string,
  afterId: number,
  signal: AbortSignal,
  onSignal: (signal: WorkerSignal) => void,
): Promise<number> {
  const response = await fetch(
    endpoint(options.mainUrl, `/api/workers/${encodeURIComponent(workerId)}/signals`),
    {
      headers: {
        Accept: 'text/event-stream',
        'Last-Event-ID': String(afterId),
        ...authHeaders(options.token),
      },
      signal,
    },
  )
  if (!response.ok) {
    throw new Error(`Worker signal stream failed (${response.status})`)
  }
  if (response.body === null) throw new Error('Worker signal stream has no body')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let lastId = afterId
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let boundary = buffer.indexOf('\n\n')
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const parsed = parseSseBlock(block)
      if (parsed.id !== undefined) lastId = parsed.id
      if (parsed.data !== undefined) {
        try {
          const signalValue = normalizeSignal(JSON.parse(parsed.data))
          if (signalValue !== undefined && signalValue.id > afterId) onSignal(signalValue)
        } catch {
          // A malformed signal is dropped; the ring replays it on the next reconnect.
        }
      }
      boundary = buffer.indexOf('\n\n')
    }
  }
  return lastId
}

export async function longPollSignals(
  options: WorkerRunOptions,
  workerId: string,
  afterId: number,
  signal: AbortSignal,
): Promise<WorkerSignal[]> {
  const response = await fetch(
    endpoint(options.mainUrl, `/api/workers/${encodeURIComponent(workerId)}/signals?wait=25`),
    {
      headers: {
        Accept: 'application/json',
        'Last-Event-ID': String(afterId),
        ...authHeaders(options.token),
      },
      signal,
    },
  )
  if (!response.ok) throw new Error(`Worker signal poll failed (${response.status})`)
  const body = (await response.json()) as { signals?: unknown }
  if (!Array.isArray(body.signals)) return []
  return body.signals
    .map((value) => normalizeSignal(value))
    .filter((value): value is WorkerSignal => value !== undefined)
}
