import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type RouterPanel, fetchRouterPanel } from '../lib/api'
import { TEXT, money } from '../lib/contract'
import RouterView from './RouterView.vue'

vi.mock('../lib/api', () => ({ fetchRouterPanel: vi.fn() }))

const panelMock = vi.mocked(fetchRouterPanel)

const ROUTER_TOKEN_KEY = 'mt-router-token'

function panel(logs: RouterPanel['logs'] = []): RouterPanel {
  return {
    dashboard: {
      today: { calls: 3, totalCost: 0.42 },
      month: { calls: 40, totalCost: 12.5 },
      budgetRemaining: 4.5,
      budgetLimit: 10,
      clientBudgetLimit: null,
    },
    pool: {
      mockMode: true,
      totalKeys: 4,
      activeKeys: 3,
      rateLimitedKeys: 1,
      blockedKeys: 0,
      upstreams: [
        {
          name: 'openai',
          kind: 'openai',
          keyless: true,
          total: 2,
          available: 2,
          rateLimited: 0,
          disabled: 0,
        },
      ],
    },
    logs,
  }
}

const callLog = [
  {
    timestamp: '2026-11-24T10:00:00Z',
    model: 'gpt-4o-mini',
    promptTokens: 10,
    completionTokens: 5,
    cost: 0.01,
    client: 'tui',
  },
]

beforeEach(() => {
  sessionStorage.clear()
  panelMock.mockResolvedValue(panel())
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('RouterView', () => {
  it('shows the §6 loading string while the panel is in flight', () => {
    panelMock.mockReturnValue(new Promise<RouterPanel>(() => {}))
    const wrapper = mount(RouterView)
    expect(wrapper.find('[data-testid="router-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="router-loading"]').text()).toContain(TEXT.loadingRouter)
    wrapper.unmount()
  })

  it('renders the §4 panel: token field, budget cards, pool, recent calls', async () => {
    const wrapper = mount(RouterView)
    await flushPromises()

    expect(wrapper.get('label').text()).toBe('Router token')
    expect(wrapper.get('[data-testid="router-token-input"]').attributes('type')).toBe('password')
    expect(wrapper.text()).toContain('Today')
    expect(wrapper.text()).toContain(money(0.42))
    expect(wrapper.text()).toContain('Month')
    expect(wrapper.text()).toContain(money(12.5))
    expect(wrapper.text()).toContain('Daily budget')
    expect(wrapper.text()).toContain('Pool')
    expect(wrapper.text()).toContain('MOCK')
    expect(wrapper.text()).toContain('Recent calls')
    expect(wrapper.text()).toContain(TEXT.noRouterCalls)
    expect(wrapper.text()).toContain('openai')
    expect(wrapper.get('[data-testid="router-dashboard"]').text()).toContain(money(0.42))
    expect(wrapper.get('[data-testid="router-pool"]').text()).toContain('MOCK')
    expect(wrapper.get('[data-testid="router-logs"]').text()).toContain(TEXT.noRouterCalls)
    wrapper.unmount()
  })

  it('renders a recent call row with tokens and cost', async () => {
    panelMock.mockResolvedValue(panel(callLog))
    const wrapper = mount(RouterView)
    await flushPromises()

    const row = wrapper.get('[data-testid="router-log-row-0"]')
    expect(row.text()).toContain('gpt-4o-mini')
    expect(row.text()).toContain('tui')
    expect(row.text()).toContain('15 tokens')
    expect(row.text()).toContain(money(0.01))
    wrapper.unmount()
  })

  it('keeps the token in sessionStorage under mt-router-token', async () => {
    const wrapper = mount(RouterView)
    await flushPromises()

    await wrapper.get('input').setValue('secret-token')
    await wrapper.get('input').trigger('change')
    expect(sessionStorage.getItem(ROUTER_TOKEN_KEY)).toBe('secret-token')

    await wrapper.get('input').setValue('')
    await wrapper.get('input').trigger('change')
    expect(sessionStorage.getItem(ROUTER_TOKEN_KEY)).toBeNull()
    wrapper.unmount()
  })

  it('reads a stored token on mount and passes it to the panel loader', async () => {
    sessionStorage.setItem(ROUTER_TOKEN_KEY, 'stored')
    const wrapper = mount(RouterView)
    await flushPromises()

    expect(wrapper.get('input').element).toHaveProperty('value', 'stored')
    expect(panelMock).toHaveBeenCalledWith('stored')
    wrapper.unmount()
  })

  it('shows the §6 401 sentence with a Retry link', async () => {
    panelMock.mockRejectedValueOnce(new Error(TEXT.routerTokenRequired))
    const wrapper = mount(RouterView)
    await flushPromises()
    expect(wrapper.get('[data-testid="router-error"]').text()).toContain(TEXT.routerTokenRequired)

    panelMock.mockResolvedValue(panel())
    await wrapper.get('[data-testid="router-refresh"]').trigger('click')
    await flushPromises()
    expect(panelMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Today')
    wrapper.unmount()
  })
})
