import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Toolbar from '../shell/Toolbar.vue'
import AgentChatPanel from './AgentChatPanel.vue'

const VIEW = {
  id: 's-1',
  mode: 'assist',
  status: 'idle',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body }
}

/** jsdom ships no EventSource; the panel only needs `addEventListener`/`close` plus a push hook. */
class FakeEventSource {
  static instances: FakeEventSource[] = []
  readonly listeners = new Map<string, Array<(event: Event) => void>>()
  closed = false

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string, payload: unknown, id = 0): void {
    const event = { data: JSON.stringify(payload), lastEventId: String(id) } as unknown as Event
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

let fetchMock: ReturnType<typeof vi.fn>

async function openPanel(wrapper: ReturnType<typeof mount>) {
  await wrapper.get('[data-testid="agent-chat-button"]').trigger('click')
  await flushPromises()
}

async function sendPrompt(wrapper: ReturnType<typeof mount>, text: string) {
  await wrapper.get('[data-testid="agent-chat-input"]').setValue(text)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  FakeEventSource.instances = []
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/agent/sessions') {
      return init?.method === 'POST' ? jsonResponse(VIEW) : jsonResponse([VIEW])
    }
    if (url.endsWith('/prompt')) return jsonResponse({ ...VIEW, status: 'running' })
    if (url.endsWith('/abort')) return jsonResponse(VIEW)
    return jsonResponse({}, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AgentChatPanel', () => {
  it('renders the chat button immediately after the notification bell', () => {
    const wrapper = mount(Toolbar, { props: { title: '', target: null } })
    const order = wrapper
      .findAll('[data-testid="notifications-button"], [data-testid="agent-chat-button"]')
      .map((node) => node.attributes('data-testid'))
    expect(order).toEqual(['notifications-button', 'agent-chat-button'])

    const button = wrapper.get('[data-testid="agent-chat-button"]')
    expect(button.attributes('aria-label')).toBe('Agent chat')
    expect(button.attributes('aria-haspopup')).toBe('dialog')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(button.find('svg').exists()).toBe(true)
    wrapper.unmount()
  })

  it('stacks the composer: mode picker left, send icon right', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)

    const form = wrapper.get('form')
    const textarea = form.get('[data-testid="agent-chat-input"]')
    const mode = form.get('[data-testid="agent-chat-mode"]')
    const send = form.get('[data-testid="agent-chat-send"]')

    expect(textarea.element.compareDocumentPosition(mode.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(mode.element.compareDocumentPosition(send.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(mode.findAll('option').map((option) => option.attributes('value'))).toEqual([
      'assist',
      'book',
    ])
    expect(send.attributes('aria-label')).toBe('Send')
    expect(send.find('svg').exists()).toBe(true)
    expect(send.attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="agent-chat-input"]').setValue('hello')
    expect(send.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('starts a session in the mode picked from the composer', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    fetchMock.mockClear()

    await wrapper.get('[data-testid="agent-chat-mode"]').setValue('book')
    await flushPromises()

    expect(fetchMock).toHaveBeenLastCalledWith('/api/agent/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'book' }),
    })
    expect(
      (wrapper.get('[data-testid="agent-chat-mode"]').element as HTMLSelectElement).value,
    ).toBe('book')
    expect(FakeEventSource.instances.at(-1)?.url).toBe('/api/agent/sessions/s-1/events')
    wrapper.unmount()
  })

  it('lists sessions in history and restores one on click', async () => {
    const older = {
      ...VIEW,
      id: 's-2',
      mode: 'book' as const,
      status: 'idle' as const,
      updatedAt: '2026-01-02T00:00:00.000Z',
    }
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/agent/sessions') {
        return init?.method === 'POST' ? jsonResponse(VIEW) : jsonResponse([older, VIEW])
      }
      if (url.endsWith('/abort')) return jsonResponse(VIEW)
      return jsonResponse({}, 404)
    })

    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    await wrapper.get('[data-testid="agent-chat-history"]').trigger('click')
    await flushPromises()

    expect(
      wrapper
        .findAll('[data-testid="agent-chat-history"], [data-testid="agent-chat-close"]')
        .map((node) => node.attributes('data-testid')),
    ).toEqual(['agent-chat-history', 'agent-chat-close'])
    expect(wrapper.find('[data-testid="agent-chat-history-view"]').exists()).toBe(true)
    expect(wrapper.find('form').exists()).toBe(false)

    const items = wrapper.findAll('[data-testid="agent-chat-history-item"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.text()).toContain('s-2')
    expect(items[0]?.text()).toContain('book')

    await items[0]?.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="agent-chat-history-view"]').exists()).toBe(false)
    expect(FakeEventSource.instances.at(-1)?.url).toBe('/api/agent/sessions/s-2/events')
    expect(
      (wrapper.get('[data-testid="agent-chat-mode"]').element as HTMLSelectElement).value,
    ).toBe('book')
    expect(wrapper.get('[data-testid="agent-chat-messages"]').text()).toContain('Ask the agent')
    wrapper.unmount()
  })

  it('returns from history with the back button and shows the empty state', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/agent/sessions') {
        return init?.method === 'POST' ? jsonResponse(VIEW) : jsonResponse([])
      }
      return jsonResponse({}, 404)
    })

    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    await wrapper.get('[data-testid="agent-chat-history"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="agent-chat-history-empty"]').text()).toContain('No sessions')
    await wrapper.get('[data-testid="agent-chat-back"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="agent-chat-history-view"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="agent-chat-empty"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('opens a right drawer and starts one session', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)

    const drawer = wrapper.get('[data-testid="agent-chat-drawer"]')
    expect(drawer.attributes('role')).toBe('dialog')
    expect(drawer.classes()).toEqual(
      expect.arrayContaining(['fixed', 'inset-y-0', 'right-0', 'z-40']),
    )
    expect(wrapper.get('[data-testid="agent-chat-button"]').attributes('aria-expanded')).toBe(
      'true',
    )
    expect(fetchMock).toHaveBeenCalledWith('/api/agent/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'assist' }),
    })
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(FakeEventSource.instances[0]?.url).toBe('/api/agent/sessions/s-1/events')
    wrapper.unmount()
  })

  it('streams text deltas and tool cards from the fake SSE', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    await sendPrompt(wrapper, 'hi there')

    expect(fetchMock).toHaveBeenLastCalledWith('/api/agent/sessions/s-1/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hi there' }),
    })
    expect(wrapper.get('[data-testid="agent-message-user"]').text()).toContain('hi there')

    const stream = FakeEventSource.instances[0]
    stream?.emit('agent_start', { type: 'agent_start' }, 1)
    stream?.emit('text_delta', { type: 'text_delta', text: 'Hello' }, 2)
    stream?.emit('text_delta', { type: 'text_delta', text: ' world' }, 3)
    stream?.emit(
      'tool_start',
      { type: 'tool_start', id: 't1', name: 'read_file', args: { path: 'a.ts' } },
      4,
    )
    await flushPromises()

    expect(wrapper.find('[data-testid="agent-chat-abort"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="agent-message-assistant"]').text()).toContain('Hello world')
    const cards = wrapper.findAll('[data-testid="agent-tool-card"]')
    expect(cards).toHaveLength(1)
    expect(cards[0]?.text()).toContain('read_file')
    expect(cards[0]?.text()).toContain('running')

    stream?.emit(
      'tool_end',
      { type: 'tool_end', id: 't1', name: 'read_file', ok: true, output: 'file body' },
      5,
    )
    stream?.emit('agent_end', { type: 'agent_end' }, 6)
    await flushPromises()

    expect(wrapper.get('[data-testid="agent-tool-output"]').text()).toBe('file body')
    expect(wrapper.get('[data-testid="agent-tool-card"]').text()).toContain('ok')
    expect(stream?.closed).toBe(true)
    expect(wrapper.find('[data-testid="agent-chat-abort"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="agent-chat-error"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the MT_AGENT_WEB hint when the server answers 403', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({}, 403))
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)

    const hint = wrapper.get('[data-testid="agent-chat-hint"]')
    expect(hint.text()).toContain('MT_AGENT_WEB')
    expect(wrapper.get('[data-testid="agent-chat-input"]').attributes('disabled')).toBeDefined()
    expect(FakeEventSource.instances).toHaveLength(0)
    wrapper.unmount()
  })

  it('aborts the running turn', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    await sendPrompt(wrapper, 'go')
    FakeEventSource.instances[0]?.emit('agent_start', { type: 'agent_start' }, 1)
    await flushPromises()

    await wrapper.get('[data-testid="agent-chat-abort"]').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenLastCalledWith('/api/agent/sessions/s-1/abort', {
      method: 'POST',
    })
    expect(wrapper.find('[data-testid="agent-chat-abort"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('closes the drawer on Escape and on backdrop click', async () => {
    const wrapper = mount(AgentChatPanel)
    await openPanel(wrapper)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="agent-chat-drawer"]').exists()).toBe(false)

    await openPanel(wrapper)
    await wrapper.get('[data-testid="agent-chat-backdrop"]').trigger('click')
    expect(wrapper.find('[data-testid="agent-chat-drawer"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
