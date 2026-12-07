import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import { type SkillSurface, fetchSkillSurface } from '../lib/skill-api'
import SidebarSkillPanel from './SidebarSkillPanel.vue'

vi.mock('../lib/skill-api', () => ({ fetchSkillSurface: vi.fn() }))

const fetchSkillMock = vi.mocked(fetchSkillSurface)

function surface(overrides: Partial<SkillSurface> = {}): SkillSurface {
  return {
    schemaVersion: 1,
    source: 'docs/SKILL.md',
    available: true,
    version: '1.58.0',
    text: '# mt',
    hash: 'a'.repeat(64),
    bytes: 2048,
    drift: { status: 'ok', detail: 'docs/SKILL.md matches the copy mt skill prints.' },
    installTargets: [
      { name: 'agents', dir: '.agent/skills/mt', command: 'mt skill --install --target agents' },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  fetchSkillMock.mockResolvedValue(surface())
})

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('SidebarSkillPanel', () => {
  it('shows the loading string', () => {
    fetchSkillMock.mockReturnValue(new Promise<SkillSurface>(() => {}))
    const wrapper = mount(SidebarSkillPanel)
    expect(wrapper.get('[data-testid="sidebar-skill-loading"]').text()).toContain(TEXT.loadingSkill)
    wrapper.unmount()
  })

  it('shows an error with a retry that refetches', async () => {
    fetchSkillMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(SidebarSkillPanel)
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-skill-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="sidebar-skill-retry"]').trigger('click')
    await flushPromises()
    expect(fetchSkillMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="sidebar-skill-status"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the unavailable empty state', async () => {
    fetchSkillMock.mockResolvedValue(surface({ available: false }))
    const wrapper = mount(SidebarSkillPanel)
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-skill-empty"]').text()).toContain('not available')
    wrapper.unmount()
  })

  it('shows version, drift and install commands, then opens the screen', async () => {
    const wrapper = mount(SidebarSkillPanel)
    await flushPromises()

    const status = wrapper.get('[data-testid="sidebar-skill-status"]').text()
    expect(status).toContain('docs/SKILL.md')
    expect(status).toContain('v1.58.0')
    expect(wrapper.get('[data-testid="sidebar-skill-drift"]').text()).toBe('in sync')
    expect(wrapper.get('[data-testid="sidebar-skill-targets"]').text()).toContain(
      'mt skill --install --target agents',
    )

    await wrapper.get('[data-testid="sidebar-skill-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['skill']])
    wrapper.unmount()
  })
})
