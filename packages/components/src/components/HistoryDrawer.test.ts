import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HistoryDrawer from './HistoryDrawer.vue'

function mountDrawer() {
  return mount(HistoryDrawer, { attachTo: document.body })
}

const mounted: Array<ReturnType<typeof mountDrawer>> = []

function track(wrapper: ReturnType<typeof mountDrawer>): ReturnType<typeof mountDrawer> {
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.restoreAllMocks()
})

describe('HistoryDrawer', () => {
  it('renders a closed trigger with the history icon and no drawer', () => {
    const wrapper = track(mountDrawer())
    const button = wrapper.get('[data-testid="history-button"]')
    expect(button.attributes('aria-label')).toBe('Project history')
    expect(button.attributes('title')).toBe('Project history')
    expect(button.attributes('data-tooltip')).toBe('Project history')
    expect(button.attributes('aria-haspopup')).toBe('dialog')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(button.find('svg path').exists()).toBe(true)
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
  })

  it('opens the drawer and closes it from the button, backdrop and Escape', async () => {
    const wrapper = track(mountDrawer())
    const button = wrapper.get('[data-testid="history-button"]')

    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('true')
    const drawer = wrapper.get('[data-testid="history-drawer"]')
    expect(drawer.attributes('role')).toBe('dialog')
    expect(drawer.attributes('aria-label')).toBe('Project history')

    await wrapper.get('[data-testid="history-drawer-close"]').trigger('click')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)

    await button.trigger('click')
    await wrapper.get('[data-testid="history-drawer-backdrop"]').trigger('click')
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)

    await button.trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="history-drawer"]').exists()).toBe(false)
  })

  it('shows the Git tab by default and switches to Snapshots', async () => {
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')

    const gitTab = wrapper.get('[data-testid="history-tab-git"]')
    const snapshotsTab = wrapper.get('[data-testid="history-tab-snapshots"]')
    expect(gitTab.attributes('role')).toBe('tab')
    expect(gitTab.attributes('aria-selected')).toBe('true')
    expect(snapshotsTab.attributes('aria-selected')).toBe('false')
    expect(gitTab.text()).toBe('Git')
    expect(snapshotsTab.text()).toBe('Snapshots')

    await snapshotsTab.trigger('click')
    expect(gitTab.attributes('aria-selected')).toBe('false')
    expect(snapshotsTab.attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-testid="history-snapshots-stub"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="history-git-stub"]').isVisible()).toBe(false)
  })

  it('names the task that will fill each stub', async () => {
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')

    expect(wrapper.get('[data-testid="history-git-task"]').text()).toBe('Will be done in T452')
    expect(wrapper.get('[data-testid="history-snapshots-task"]').text()).toBe(
      'Will be done in T454',
    )
    expect(wrapper.get('[data-testid="history-ui-task"]').text()).toContain('T455')
    expect(wrapper.get('[data-testid="history-git-stub"]').text()).toContain('read-only')
    expect(wrapper.get('[data-testid="history-snapshots-stub"]').text()).toContain('without git')
  })

  it('does not call the network while the stub is open', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    await wrapper.get('[data-testid="history-tab-snapshots"]').trigger('click')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('cycles the drawer width sm → md → xl from the header toggle', async () => {
    const wrapper = track(mountDrawer())
    await wrapper.get('[data-testid="history-button"]').trigger('click')
    const drawer = wrapper.get('[data-testid="history-drawer"]')
    const toggle = wrapper.get('[data-testid="drawer-size-toggle"]')
    expect(toggle.attributes('aria-label')).toBe('Drawer size: md')
    expect(drawer.classes()).toContain('w-[480px]')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-1/2')
    expect(drawer.classes()).toContain('min-w-[560px]')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-[360px]')

    await toggle.trigger('click')
    expect(drawer.classes()).toContain('w-[480px]')
  })
})
