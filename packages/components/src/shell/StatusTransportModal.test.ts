import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import type { LiveState } from '../lib/transport/live'
import { forceLiveTier, retryLiveTransport, subscribeLiveRuns } from '../lib/transport/live-runs'
import StatusTransportModal from './StatusTransportModal.vue'
import type { StatusTransportModalHandle } from './types'

vi.mock('../lib/transport/live-runs', () => ({
  subscribeLiveRuns: vi.fn(() => () => {}),
  onLiveState: vi.fn(() => () => {}),
  liveTier: vi.fn(() => 'sse'),
  liveState: vi.fn(),
  forceLiveTier: vi.fn(),
  retryLiveTransport: vi.fn(),
}))

vi.mock('../lib/chrome-api', () => ({
  fetchInspect: vi.fn(),
  runInstall: vi.fn(),
}))

const fetchInspectMock = vi.mocked(fetchInspect)
const subscribeMock = vi.mocked(subscribeLiveRuns)

let host: HTMLElement
/** Wrappers this file mounted; unmounted in `afterEach` so no Teleport outlives its container. */
const mounted: VueWrapper[] = []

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

function doc(patch: Partial<InspectDocument> = {}): InspectDocument {
  return {
    runId: 'abcdef12-3456',
    pipelineId: 'samples/demo.ts',
    pipelineName: 'demo',
    state: 'failed',
    startedAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T10:00:05.000Z',
    checkpoint: { stepId: 'source', state: 'done' },
    logTail: ['2026-11-26T10:00:04.000Z [ERROR] counter died'],
    deadLetters: [
      {
        timestamp: '2026-11-26T10:00:04.000Z',
        stepId: 'counter',
        error: { name: 'Error', message: 'counter died' },
      },
    ],
    files: ['state.json'],
    ...patch,
  }
}

/** Teleported dialog node (it is a child of `body`, never of the mount host). */
function modal(): Element | null {
  return document.querySelector('[data-testid="status-sse-modal"]')
}

function text(id: string): string {
  return modal()?.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? ''
}

/** The modal owns its visibility (T469): tests open it through the exposed handle. */
function modalHandle(wrapper: VueWrapper): StatusTransportModalHandle {
  return wrapper.vm as unknown as StatusTransportModalHandle
}

async function open(props: Record<string, unknown> = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const wrapper = mount(StatusTransportModal, {
    props: { live: live(), ...props },
    attachTo: host,
  })
  mounted.push(wrapper)
  modalHandle(wrapper).open()
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  fetchInspectMock.mockResolvedValue(doc())
  localStorage.clear()
})

afterEach(() => {
  // A still-mounted Teleport patching into a cleared body throws after the test; unmount first.
  for (const wrapper of mounted) {
    try {
      wrapper.unmount()
    } catch {
      // The test already tore it down.
    }
  }
  mounted.length = 0
  vi.clearAllMocks()
  document.documentElement.style.overflow = ''
  document.documentElement.style.paddingRight = ''
  host?.remove()
  document.body.innerHTML = ''
})

describe('StatusTransportModal', () => {
  it('renders nothing until it is opened', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    const wrapper = mount(StatusTransportModal, {
      props: { live: live(), runId: 'abcdef12-3456' },
      attachTo: host,
    })
    mounted.push(wrapper)
    await flushPromises()
    expect(modal()).toBeNull()
    expect(fetchInspectMock).not.toHaveBeenCalled()
    expect(document.documentElement.style.overflow).toBe('')

    modalHandle(wrapper).open()
    await flushPromises()
    expect(modal()).not.toBeNull()
    expect(fetchInspectMock).toHaveBeenCalledWith('abcdef12-3456')
    wrapper.unmount()
  })

  it('locks the layout contract: teleported overlay, clamped panel, internal scroll', async () => {
    await open({ runId: 'abcdef12-3456' })
    const root = document.querySelector('[data-testid="status-sse-modal-root"]')
    const panel = modal()
    if (panel === null || root === null) throw new Error('the dialog did not teleport to body')

    // Teleported out of the footer, so the `overflow-hidden` shell cannot clip it.
    expect(document.body.contains(panel)).toBe(true)
    expect(host.contains(panel)).toBe(false)

    expect(root.classList.contains('fixed')).toBe(true)
    expect(root.classList.contains('inset-0')).toBe(true)
    expect(root.classList.contains('z-50')).toBe(true)

    expect(panel.classList.contains('max-h-[min(24rem,80vh)]')).toBe(true)
    expect(panel.classList.contains('w-[480px]')).toBe(true)
    expect(panel.classList.contains('max-w-[94vw]')).toBe(true)
    expect(panel.classList.contains('overflow-hidden')).toBe(true)

    const scroller = panel.querySelector('.overscroll-contain')
    expect(scroller?.classList.contains('overflow-auto')).toBe(true)
    expect(scroller?.classList.contains('min-h-0')).toBe(true)
  })

  it('cycles the width through md → xl → sm and persists it', async () => {
    await open()
    const panel = () => modal()
    const toggle = () => panel()?.querySelector('[data-testid="drawer-size-toggle"]')

    expect(panel()?.classList.contains('w-[480px]')).toBe(true)

    toggle()?.dispatchEvent(new Event('click'))
    await flushPromises()
    expect(panel()?.classList.contains('w-1/2')).toBe(true)
    expect(panel()?.classList.contains('min-w-[560px]')).toBe(true)
    expect(localStorage.getItem('mt-drawer-size:status-transport')).toBe('xl')

    toggle()?.dispatchEvent(new Event('click'))
    await flushPromises()
    expect(panel()?.classList.contains('w-[360px]')).toBe(true)
    expect(panel()?.classList.contains('w-1/2')).toBe(false)
    expect(localStorage.getItem('mt-drawer-size:status-transport')).toBe('sm')

    toggle()?.dispatchEvent(new Event('click'))
    await flushPromises()
    expect(panel()?.classList.contains('w-[480px]')).toBe(true)
  })

  it('honours the persisted width on open', async () => {
    localStorage.setItem('mt-drawer-size:status-transport', 'xl')
    await open()
    expect(modal()?.classList.contains('w-1/2')).toBe(true)
  })

  it('keeps Escape, backdrop and close working with the size toggle present', async () => {
    const wrapper = await open()
    const panel = modal()
    const focusables = Array.from(panel?.querySelectorAll<HTMLElement>('button') ?? [])
    const toggle = panel?.querySelector('[data-testid="drawer-size-toggle"]')
    expect(toggle).not.toBeNull()
    expect(focusables).toContain(toggle)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('reports the tier, the cursor, the retries and the last error', async () => {
    await open({
      live: live({
        tier: 'poll',
        since: 17,
        failures: 2,
        lastError: 'sse: no data (blocked or buffered)',
        nextUpgradeAt: Date.parse('2026-11-26T10:01:00.000Z'),
        lastEventAt: Date.parse('2026-11-26T10:00:30.000Z'),
      }),
    })

    expect(text('status-sse-modal-tier')).toContain('polling')
    expect(text('status-sse-modal-cursor')).toBe('17')
    expect(text('status-sse-modal-retries')).toBe('2')
    expect(text('status-sse-modal-error')).toContain('sse: no data (blocked or buffered)')
    expect(text('status-sse-modal-upgrade')).not.toBe('not scheduled')
    expect(text('status-sse-modal-last-event')).not.toBe('no events yet')
  })

  it('says so when the feed never delivered anything', async () => {
    await open({ live: live({ tier: 'offline' }) })
    expect(text('status-sse-modal-tier')).toContain('offline')
    expect(text('status-sse-modal-last-event')).toBe('no events yet')
    expect(text('status-sse-modal-error')).toBe('none')
    expect(text('status-sse-modal-upgrade')).toBe('not scheduled')
  })

  it('forces a tier and retries through the shared transport', async () => {
    await open({ live: live({ tier: 'poll' }) })
    const panel = modal()

    panel
      ?.querySelector('[data-testid="status-sse-modal-force-sse"]')
      ?.dispatchEvent(new Event('click'))
    panel
      ?.querySelector('[data-testid="status-sse-modal-retry"]')
      ?.dispatchEvent(new Event('click'))

    expect(forceLiveTier).toHaveBeenCalledWith('sse')
    expect(retryLiveTransport).toHaveBeenCalled()
  })

  it('disables the force button of the tier already in use', async () => {
    await open({ live: live({ tier: 'poll' }) })
    expect(
      modal()
        ?.querySelector('[data-testid="status-sse-modal-force-poll"]')
        ?.hasAttribute('disabled'),
    ).toBe(true)
    expect(
      modal()
        ?.querySelector('[data-testid="status-sse-modal-force-sse"]')
        ?.hasAttribute('disabled'),
    ).toBe(false)
  })

  it('shows the run info, the log tail and the errors of the active run', async () => {
    await open({ runId: 'abcdef12-3456', runState: 'failed' })
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenCalledWith('abcdef12-3456')
    expect(text('status-sse-modal-run-id')).toBe('abcd')
    expect(text('status-sse-modal-run-state')).toBe('FAILED')
    expect(text('status-sse-modal-run-pipeline')).toBe('demo')
    expect(text('status-sse-modal-log')).toContain('counter died')
    expect(text('status-sse-modal-dead-letters')).toContain('counter · Error: counter died')
  })

  it('states empty logs and dead letters explicitly', async () => {
    fetchInspectMock.mockResolvedValue(doc({ logTail: [], deadLetters: [] }))
    await open({ runId: 'abcdef12-3456' })
    await flushPromises()

    expect(text('status-sse-modal-log-empty')).toBe('No log lines.')
    expect(text('status-sse-modal-dead-letters-empty')).toBe('No dead letters.')
  })

  it('says so when no run tab is active', async () => {
    await open()
    expect(fetchInspectMock).not.toHaveBeenCalled()
    expect(text('status-sse-modal-run-empty')).toBe('No run selected.')
  })

  it('surfaces an inspect failure with a retry', async () => {
    fetchInspectMock.mockRejectedValue(new Error('Run not found'))
    await open({ runId: 'abcdef12-3456' })
    await flushPromises()

    expect(text('status-sse-modal-run-error')).toContain('Run not found')
    expect(text('status-sse-modal-log-empty')).toBe('No log lines.')

    fetchInspectMock.mockResolvedValue(doc())
    modal()
      ?.querySelector('[data-testid="status-sse-modal-run-error-retry"]')
      ?.dispatchEvent(new Event('click'))
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-testid="status-sse-modal-run-error"]')).toBeNull()
  })

  it('refetches the run only when the live snapshot reports a new rev', async () => {
    await open({ runId: 'abcdef12-3456' })
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)

    const sink = subscribeMock.mock.calls[0]?.[0]
    if (!sink) throw new Error('the modal did not subscribe to the live feed')
    sink([{ id: 'abcdef12-3456', state: 'running', rev: 'r1' }])
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)

    sink([{ id: 'abcdef12-3456', state: 'running', rev: 'r1' }])
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(2)
  })

  it('re-fetches when the active run tab changes', async () => {
    const wrapper = await open({ runId: 'abcdef12-3456' })
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenNthCalledWith(1, 'abcdef12-3456')

    // Navigating closes the modal (hashchange); the next open names the new run (T469).
    modalHandle(wrapper).close()
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(modal()).toBeNull()

    await wrapper.setProps({ runId: 'fedcba65-4321' })
    modalHandle(wrapper).open()
    await flushPromises()

    expect(fetchInspectMock).toHaveBeenNthCalledWith(2, 'fedcba65-4321')
    expect(modal()).not.toBeNull()
    wrapper.unmount()
  })

  it('stops fetching once closed', async () => {
    const wrapper = await open({ runId: 'abcdef12-3456' })
    modalHandle(wrapper).close()
    await flushPromises()

    const sink = subscribeMock.mock.calls[0]?.[0]
    sink?.([{ id: 'abcdef12-3456', state: 'running', rev: 'r2' }])
    await flushPromises()
    expect(fetchInspectMock).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('closes on Escape, on the backdrop and on the close button', async () => {
    const wrapper = await open()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(modal()).toBeNull()

    // Reopening shows the surface again; each affordance then closes it exactly once.
    modalHandle(wrapper).open()
    await flushPromises()
    document
      .querySelector('[data-testid="status-sse-modal-backdrop"]')
      ?.dispatchEvent(new Event('click'))
    expect(wrapper.emitted('close')).toHaveLength(2)

    modalHandle(wrapper).open()
    await flushPromises()
    modal()
      ?.querySelector('[data-testid="status-sse-modal-close"]')
      ?.dispatchEvent(new Event('click'))
    expect(wrapper.emitted('close')).toHaveLength(3)
  })

  it('moves focus into the dialog and keeps Tab inside it', async () => {
    await open({ live: live({ lastError: 'sse: HTTP 502' }) })
    const panel = modal()
    expect(document.activeElement).toBe(panel)

    const focusables = Array.from(
      panel?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [],
    )
    expect(focusables.length).toBeGreaterThan(1)
    const last = focusables.at(-1)
    last?.focus()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    expect(document.activeElement).toBe(focusables[0])

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))
    expect(document.activeElement).toBe(last)
  })

  it('leaves the page scroll alone while the shell does not scroll', async () => {
    await open()
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('locks and unlocks the scrolling element when it does scroll', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => 2000,
    })
    try {
      const wrapper = await open()
      expect(document.documentElement.style.overflow).toBe('hidden')
      expect(document.documentElement.style.paddingRight).not.toBe('')

      modalHandle(wrapper).close()
      expect(document.documentElement.style.overflow).toBe('')
      expect(document.documentElement.style.paddingRight).toBe('')
    } finally {
      Reflect.deleteProperty(document.documentElement, 'scrollHeight')
    }
  })

  it('releases everything when it unmounts while open', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => 2000,
    })
    try {
      const wrapper = await open({ runId: 'abcdef12-3456' })
      expect(document.documentElement.style.overflow).toBe('hidden')
      wrapper.unmount()
      expect(modal()).toBeNull()
      expect(document.documentElement.style.overflow).toBe('')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      expect(modal()).toBeNull()
    } finally {
      Reflect.deleteProperty(document.documentElement, 'scrollHeight')
    }
  })

  it('closes when the route changes under it', async () => {
    const wrapper = await open()
    window.dispatchEvent(new Event('hashchange'))
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(modal()).toBeNull()
    wrapper.unmount()
  })
})
