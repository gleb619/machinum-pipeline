import { describe, expect, it, vi } from 'vitest'
import type { HostRequest, HostToWebview } from './messages'
import { type MessageTarget, type WebviewApi, createVscodeHost } from './vscode-host'

function fakeTarget() {
  let listener: ((event: MessageEvent<HostToWebview>) => void) | null = null
  return {
    addEventListener: (_type: string, next: EventListener) => {
      listener = next as (event: MessageEvent<HostToWebview>) => void
    },
    removeEventListener: () => {
      listener = null
    },
    emit: (data: HostToWebview) => listener?.({ data } as MessageEvent<HostToWebview>),
    hasListener: () => listener !== null,
  }
}

function fakeApi(initial: Record<string, unknown> = {}) {
  const posted: HostRequest[] = []
  let state: unknown = { ...initial }
  const api: WebviewApi = {
    postMessage: (message) => posted.push(message as HostRequest),
    getState: <T>() => state as T | undefined,
    setState: <T>(next: T) => {
      state = next
    },
  }
  return { api, posted }
}

describe('createVscodeHost', () => {
  it('posts a correlated request and resolves its response', async () => {
    const target = fakeTarget()
    const { api, posted } = fakeApi()
    const host = createVscodeHost({ api, target: target as MessageTarget })

    const pending = host.listPipelines()
    expect(posted).toEqual([{ kind: 'listPipelines', requestId: 1 }])

    target.emit({ requestId: 1, ok: true, value: [{ path: 'a.ts', declared: 'a.ts' }] })
    await expect(pending).resolves.toEqual([{ path: 'a.ts', declared: 'a.ts' }])
  })

  it('rejects a failed response with the host error text', async () => {
    const target = fakeTarget()
    const { api } = fakeApi()
    const host = createVscodeHost({ api, target: target as MessageTarget })

    const pending = host.startRun('a.ts', { args: { x: '1' } })
    target.emit({ requestId: 1, ok: false, error: 'boom' })
    await expect(pending).rejects.toThrow('boom')
  })

  it('forwards run events and status to its subscription', () => {
    const target = fakeTarget()
    const { api, posted } = fakeApi()
    const host = createVscodeHost({ api, target: target as MessageTarget })
    const onLine = vi.fn()
    const onStatus = vi.fn()

    const stream = host.subscribeEvents('r1', { onLine, onStatus })
    expect(posted[0]).toEqual({ kind: 'subscribeEvents', runId: 'r1', requestId: 1 })

    target.emit({ kind: 'runEvent', runId: 'r1', line: { raw: '{}', id: 4, event: 'end' } })
    target.emit({ kind: 'runStatus', runId: 'r1', status: 'closed' })

    expect(onLine).toHaveBeenCalledWith({ raw: '{}', id: 4, event: 'end' })
    expect(onStatus).toHaveBeenCalledWith('closed', undefined)
    expect(stream.cursor()).toBe(4)

    stream.close()
    expect(posted.at(-1)).toMatchObject({ kind: 'unsubscribeEvents', runId: 'r1' })
  })

  it('round-trips view state through the webview API', () => {
    const target = fakeTarget()
    const { api } = fakeApi()
    const host = createVscodeHost({ api, target: target as MessageTarget })

    host.setState('graph', { zoom: 3 })
    expect(host.getState<{ zoom: number }>('graph')).toEqual({ zoom: 3 })
  })

  it('sends reveal and notify frames and detaches on dispose', () => {
    const target = fakeTarget()
    const { api, posted } = fakeApi()
    const host = createVscodeHost({ api, target: target as MessageTarget })

    host.revealLine('a.ts', 9)
    host.notify('saved')
    expect(posted).toEqual([
      { kind: 'revealLine', file: 'a.ts', line: 9, requestId: 1 },
      { kind: 'notify', message: 'saved', requestId: 2 },
    ])

    host.dispose()
    expect(target.hasListener()).toBe(false)
  })
})
