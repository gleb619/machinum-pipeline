import type { ResolvedRemoteConfig } from '../remote-client.js'
import { authHeaders, endpoint, requestJson, responseError } from './http.js'
import type { RemoteEvent, RemoteRunLogger, RemoteRunState, RemoteTerminal } from './types.js'

export async function connectOnce(
  base: string,
  token: string | undefined,
  runId: string,
  projectId: string | undefined,
  lastEventId: number,
  logger: RemoteRunLogger,
  ignoreInitialPause: boolean,
): Promise<{ terminal?: RemoteTerminal; lastEventId: number }> {
  const controller = new AbortController()
  const response = await fetch(
    endpoint(base, `/api/runs/${encodeURIComponent(runId)}/events`, {
      stream: 'true',
      projectId,
    }),
    {
      headers: {
        Accept: 'text/event-stream',
        'Last-Event-ID': String(lastEventId),
        ...authHeaders(token),
      },
      signal: controller.signal,
    },
  )
  if (!response.ok) throw await responseError(response)
  if (response.body === null) throw new Error('Remote event stream has no body')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let offset = lastEventId
  let terminal: RemoteTerminal | undefined
  let seenResumed = false

  try {
    while (terminal === undefined) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const parsed = parseSseBlock(block)
        if (parsed.id !== undefined && Number.isSafeInteger(parsed.id)) offset = parsed.id
        if (parsed.data !== undefined) {
          const event = parseRemoteEvent(parsed.data)
          if (event) {
            if (event.type === 'resumed') seenResumed = true
            const ignorePause = event.type === 'paused' && ignoreInitialPause && !seenResumed
            if (!ignorePause) logRemoteEvent(event, logger)
            const next = ignorePause ? undefined : terminalFor(event.type)
            if (next !== undefined) terminal = next
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
  } finally {
    controller.abort()
    void reader.cancel().catch(() => undefined)
  }

  return terminal === undefined ? { lastEventId: offset } : { terminal, lastEventId: offset }
}

function parseSseBlock(block: string): { id?: number; data?: string } {
  let id: number | undefined
  const data: string[] = []
  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line.startsWith('id:')) {
      const parsed = Number(line.slice(3).trim())
      if (Number.isSafeInteger(parsed) && parsed >= 0) id = parsed
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart())
    }
  }
  return data.length === 0 ? { id } : { id, data: data.join('\n') }
}

function parseRemoteEvent(data: string): RemoteEvent | undefined {
  if (data === '' || data === '{}') return undefined
  try {
    const parsed: unknown = JSON.parse(data)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    return parsed as RemoteEvent
  } catch {
    return undefined
  }
}

function terminalFor(type: string | undefined): RemoteTerminal | undefined {
  if (type === 'done') return 'done'
  if (type === 'failed') return 'failed'
  if (type === 'paused') return 'paused'
  return undefined
}

function logRemoteEvent(event: RemoteEvent, logger: RemoteRunLogger): void {
  const meta = { runId: event.runId, stepId: event.stepId, ts: event.ts }
  if (event.type === 'failed') {
    logger.error(`Remote run failed: ${event.error ?? 'unknown error'}`, meta)
  } else if (event.type === 'done') {
    logger.info('Remote run complete', meta)
  } else if (event.type === 'paused') {
    logger.warn('Remote run paused', meta)
  } else {
    logger.info(`Remote event: ${event.type ?? 'message'}`, meta)
  }
}

export async function readRemoteState(
  base: string,
  token: string | undefined,
  runId: string,
  projectId: string | undefined,
): Promise<RemoteRunState | undefined> {
  try {
    return await requestJson<RemoteRunState>(
      endpoint(base, `/api/runs/${encodeURIComponent(runId)}`, { projectId }),
      token,
    )
  } catch {
    return undefined
  }
}

export function stateTerminal(state: string | undefined): RemoteTerminal | undefined {
  if (state === 'done') return 'done'
  if (state === 'failed') return 'failed'
  if (state === 'paused') return 'paused'
  return undefined
}

export async function waitForTerminal(
  config: ResolvedRemoteConfig,
  runId: string,
  logger: RemoteRunLogger,
  initialEventId: number,
  reconnectDelayMs: number,
  ignoreInitialPause: boolean,
  projectId: string | undefined = config.projectId,
): Promise<RemoteTerminal> {
  let lastEventId = initialEventId
  for (;;) {
    try {
      const result = await connectOnce(
        config.url,
        config.token,
        runId,
        projectId,
        lastEventId,
        logger,
        ignoreInitialPause,
      )
      lastEventId = result.lastEventId
      if (result.terminal !== undefined) return result.terminal
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.warn('Remote event stream disconnected; reconnecting', {
        error: message,
      })
      const state = await readRemoteState(config.url, config.token, runId, projectId)
      const terminal = stateTerminal(state?.state)
      if (terminal !== undefined) return terminal
      if (message.includes('(404)') && state === undefined) {
        throw new Error(`Remote run not found or no event log: ${runId}`)
      }
    }
    await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, reconnectDelayMs))
  }
}

export function installPauseHandler(
  config: ResolvedRemoteConfig,
  runId: string,
  logger: RemoteRunLogger,
  pullFinal: () => Promise<void>,
): () => void {
  let pressed = 0
  let busy = false
  const handler = async (): Promise<void> => {
    pressed++
    if (pressed > 1 || busy) {
      logger.info('Detached from remote run', { runId })
      process.exit(0)
    }
    busy = true
    logger.warn('SIGINT received: pausing remote run...', { runId })
    try {
      await requestJson(
        endpoint(config.url, `/api/runs/${encodeURIComponent(runId)}/pause`),
        config.token,
        { method: 'POST' },
      )
      await pullFinal()
    } catch (err) {
      logger.warn('Remote pause failed', {
        runId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    logger.info(`Remote run paused. Run ID: ${runId}`)
    logger.info(`Resume: mt resume ${runId} --remote ${config.url}`)
    await logger.flush()
    process.exit(0)
  }
  process.on('SIGINT', handler)
  return () => process.off('SIGINT', handler)
}
