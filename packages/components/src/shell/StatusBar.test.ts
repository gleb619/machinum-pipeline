import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import type { LiveState } from '../lib/transport/live'
import StatusBar from './StatusBar.vue'

// The modal reads and steers the app-wide transport; no socket in unit tests.
vi.mock('../lib/transport/live-runs', () => ({
  subscribeLiveRuns: vi.fn(() => () => {}),
  onLiveState: vi.fn(() => () => {}),
  liveTier: vi.fn(() => 'sse'),
  liveState: vi.fn(),
  forceLiveTier: vi.fn(),
  retryLiveTransport: vi.fn(),
}))

vi.mock('../lib/chrome-api', () => ({
  fetchInspect: vi.fn().mockResolvedValue({
    runId: 'abcdef12-3456',
    pipelineId: 'samples/demo.ts',
    state: 'running',
    startedAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T10:00:01.000Z',
    checkpoint: null,
    logTail: [],
    deadLetters: [],
    files: [],
  }),
  runInstall: vi.fn(),
}))

afterEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

function live(patch: Partial<LiveState> = {}): LiveState {
  return {
    tier: 'sse',
    since: 0,
    failures: 0,
    lastError: null,
    nextUpgradeAt: null,
    lastEventAt: null,
    ...patch,
  }
}

describe('StatusBar', () => {
  it('shows the empty text without a run', () => {
    const wrapper = mount(StatusBar, { props: {} })
    expect(wrapper.text()).toContain(TEXT.noRunSelected)
    expect(wrapper.text()).toContain('No run selected.')
  })

  it('shows the state, the short run id, the step and the item count', () => {
    const wrapper = mount(StatusBar, {
      props: {
        state: 'running',
        runId: 'abcdef12-3456',
        step: { current: 2, total: 7 },
        items: 12,
      },
    })
    expect(wrapper.text()).toContain('RUNNING')
    expect(wrapper.text()).toContain('abcd')
    expect(wrapper.text()).toContain('step 2/7')
    expect(wrapper.text()).toContain('items 12')
    expect(wrapper.text()).not.toContain(TEXT.noRunSelected)
  })

  it('colours the state by the contract mapping', () => {
    const wrapper = mount(StatusBar, { props: { state: 'failed' } })
    expect(wrapper.get('footer span').classes()).toContain('text-red-400')
  })

  it('draws the run state as an inline svg instead of a text glyph', () => {
    const paused = mount(StatusBar, { props: { state: 'paused' } })
    const icon = paused.get('[data-testid="status-run"] [data-testid="status-run-icon"]')
    expect(icon.element.tagName.toLowerCase()).toBe('svg')
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(icon.attributes('fill')).toBe('currentColor')
    expect(icon.classes()).toContain('h-2.5')
    expect(icon.findAll('path').length).toBeGreaterThan(0)
    expect(paused.get('[data-testid="status-run"]').text()).toBe('PAUSED')
    expect(paused.get('[data-testid="status-run"]').text()).not.toContain('⏸')

    const running = mount(StatusBar, { props: { state: 'running' } })
    expect(running.find('[data-testid="status-run"] svg').exists()).toBe(true)
    expect(running.get('[data-testid="status-run"]').text()).not.toContain('●')

    const done = mount(StatusBar, { props: { state: 'done' } })
    expect(done.find('[data-testid="status-run"] svg path').exists()).toBe(true)
  })

  it('shows the router cost of today', () => {
    const wrapper = mount(StatusBar, { props: { routerCost: 1.5 } })
    expect(wrapper.text()).toContain('router $1.5000')
  })

  it('shows the transport tier as the connection segment', () => {
    const wrapper = mount(StatusBar, { props: { cursor: { line: 3, col: 7 } } })
    const sse = wrapper.get('[data-testid="status-sse"]')
    expect(sse.element.tagName.toLowerCase()).toBe('button')
    expect(sse.attributes('aria-haspopup')).toBe('dialog')
    expect(sse.attributes('aria-expanded')).toBe('false')
    expect(sse.text()).toContain('● sse live')
    expect(wrapper.text()).toContain('Ln 3, Col 7')

    const poll = mount(StatusBar, { props: { live: live({ tier: 'poll' }) } })
    expect(poll.get('[data-testid="status-sse"]').text()).toContain('◐ polling')

    const offline = mount(StatusBar, { props: { live: live({ tier: 'offline' }) } })
    expect(offline.get('[data-testid="status-sse"]').text()).toContain('○ offline')
  })

  it('opens the transport modal on click and marks the trigger expanded', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(StatusBar, {
      props: { state: 'running', runId: 'abcdef12-3456', live: live({ tier: 'poll' }) },
      attachTo: host,
    })

    await wrapper.get('[data-testid="status-sse"]').trigger('click')
    expect(wrapper.get('[data-testid="status-sse"]').attributes('aria-expanded')).toBe('true')
    const modal = document.querySelectorAll('[data-testid="status-sse-modal"]')
    expect(modal).toHaveLength(1)
    expect(modal[0]?.getAttribute('role')).toBe('dialog')
    expect(modal[0]?.textContent).toContain('polling')
    expect(modal[0]?.textContent).toContain('abcd')

    wrapper.unmount()
    host.remove()
    expect(document.querySelector('[data-testid="status-sse-modal"]')).toBeNull()
  })

  it('never stacks a second modal and returns focus to the trigger on Escape', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(StatusBar, { props: {}, attachTo: host })
    const trigger = wrapper.get('[data-testid="status-sse"]')

    await trigger.trigger('click')
    await trigger.trigger('focus')
    expect(document.querySelectorAll('[data-testid="status-sse-modal"]')).toHaveLength(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(document.querySelector('[data-testid="status-sse-modal"]')).toBeNull()
    expect(document.activeElement).toBe(trigger.element)

    wrapper.unmount()
    host.remove()
  })
})
