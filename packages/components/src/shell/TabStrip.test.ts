import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { pipelineTab, runTab, viewTab } from '../workspace/routes'
import TabStrip from './TabStrip.vue'
import { ICONS } from './icons'
import { VIEW_ICONS } from './view-icons'

const TABS = [viewTab('pipelines'), pipelineTab('samples/demo.ts'), runTab('abcdef12-3456')]

/** The dirty-dot slot leaves a whitespace text node between the title and the close glyph. */
function labels(tabs: { text(): string }[]): string[] {
  return tabs.map((tab) => tab.text().replace('×', '').replace(/\s+/g, ' ').trim())
}

function mountStrip(
  overrides: Partial<{
    activeId: string
    runStates: Record<string, string>
    dirtyIds: string[]
  }> = {},
) {
  return mount(TabStrip, {
    props: {
      tabs: TABS,
      activeId: overrides.activeId ?? 'view:pipelines',
      runStates: overrides.runStates,
      dirtyIds: overrides.dirtyIds,
    },
  })
}

function pathData(wrapper: ReturnType<typeof mountStrip>, selector: string): string[] {
  return wrapper
    .get(selector)
    .findAll('path')
    .map((path) => path.attributes('d') ?? '')
}

describe('TabStrip', () => {
  it('renders one tab per workspace entry, in open order', () => {
    const wrapper = mountStrip()
    const rendered = wrapper.findAll('[role="tab"]')
    expect(rendered).toHaveLength(3)
    expect(labels(rendered)).toEqual(['Pipelines', 'demo.ts', 'run abcd'])
  })

  it('marks the active tab selected and gives it the accent bar', () => {
    const wrapper = mountStrip({ activeId: 'pipeline:samples/demo.ts' })
    const rendered = wrapper.findAll('[role="tab"]')
    expect(rendered[1]?.attributes('aria-selected')).toBe('true')
    expect(rendered[0]?.attributes('aria-selected')).toBe('false')
    expect(rendered[1]?.find('.bg-blue-400').exists()).toBe(true)
    expect(rendered[0]?.find('.bg-blue-400').exists()).toBe(false)
  })

  it('keeps the tab title truncated and bounded', () => {
    const wrapper = mountStrip()
    const rendered = wrapper.findAll('[role="tab"]')
    for (const tab of rendered) {
      expect(tab.classes()).toContain('max-w-[200px]')
      expect(tab.classes()).toContain('min-w-[80px]')
    }
    expect(rendered[0]?.find('.truncate').exists()).toBe(true)
  })

  it('renders an inline SVG kind icon per tab instead of a Unicode glyph', () => {
    const wrapper = mountStrip()
    const rendered = wrapper.findAll('[role="tab"]')
    for (const tab of rendered) {
      expect(tab.find('svg').exists()).toBe(true)
      expect(tab.text()).not.toMatch(/[▤≡▷]/)
    }
  })

  it('uses the sidebar view icon, document icon and run icon for each tab kind', () => {
    const wrapper = mount(TabStrip, {
      props: {
        tabs: [viewTab('settings'), pipelineTab('samples/demo.ts'), runTab('abcdef12-3456')],
        activeId: 'view:settings',
      },
    })

    expect(pathData(wrapper, '[data-testid="tabstrip-tab-view-settings"]')).toEqual([
      ...ICONS[VIEW_ICONS.settings],
    ])
    expect(pathData(wrapper, '[data-testid="tabstrip-tab-pipeline-samples-demo-ts"]')).toEqual([
      ...ICONS.document,
    ])
    expect(pathData(wrapper, '[data-testid="tabstrip-tab-run-abcdef12-3456"]')).toEqual([
      ...ICONS.run,
    ])
  })

  it('exposes stable test ids for the strip, tabs, close buttons and menu', async () => {
    const wrapper = mountStrip()
    expect(wrapper.find('[data-testid="tabstrip"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tabstrip-tabs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tabstrip-tab-view-pipelines"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tabstrip-tab-pipeline-samples-demo-ts"]').exists()).toBe(
      true,
    )
    expect(wrapper.find('[data-testid="tabstrip-close-pipeline-samples-demo-ts"]').exists()).toBe(
      true,
    )
    await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')
    expect(wrapper.find('[data-testid="tabstrip-menu"]').exists()).toBe(true)
    expect(pathData(wrapper, '[data-testid="tabstrip-menu-button"]')).toEqual([...ICONS.tabs])
  })

  it('clips the tab row without showing a horizontal scrollbar', () => {
    const tabs = mountStrip().get('[data-testid="tabstrip-tabs"]')
    expect(tabs.classes()).toContain('scrollbar-none')
    expect(tabs.classes()).not.toContain('overflow-hidden')
  })

  it('exposes explicit previous and next tab buttons with chevron icons', () => {
    const wrapper = mountStrip()
    const previous = wrapper.get('[data-testid="tabstrip-nav-left"]')
    const next = wrapper.get('[data-testid="tabstrip-nav-right"]')

    expect(previous.attributes('aria-label')).toBe('Previous tab')
    expect(next.attributes('aria-label')).toBe('Next tab')
    expect(previous.classes()).toEqual(expect.arrayContaining(['h-8', 'w-7']))
    expect(next.classes()).toEqual(expect.arrayContaining(['h-8', 'w-7']))
    expect(pathData(wrapper, '[data-testid="tabstrip-nav-left"]')).toEqual([...ICONS.chevronLeft])
    expect(pathData(wrapper, '[data-testid="tabstrip-nav-right"]')).toEqual([...ICONS.chevronRight])
  })

  it('activates the previous and next tab in open order', async () => {
    const wrapper = mountStrip({ activeId: 'pipeline:samples/demo.ts' })

    await wrapper.get('[data-testid="tabstrip-nav-left"]').trigger('click')
    await wrapper.get('[data-testid="tabstrip-nav-right"]').trigger('click')

    expect(wrapper.emitted('activate')).toEqual([['view:pipelines'], ['run:abcdef12-3456']])
  })

  it('disables navigation at the corresponding end of the tab list', () => {
    const first = mountStrip({ activeId: 'view:pipelines' })
    expect(
      (first.get('[data-testid="tabstrip-nav-left"]').element as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(
      (first.get('[data-testid="tabstrip-nav-right"]').element as HTMLButtonElement).disabled,
    ).toBe(false)

    const last = mountStrip({ activeId: 'run:abcdef12-3456' })
    expect(
      (last.get('[data-testid="tabstrip-nav-left"]').element as HTMLButtonElement).disabled,
    ).toBe(false)
    expect(
      (last.get('[data-testid="tabstrip-nav-right"]').element as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('scrolls the active tab into view when the active tab changes', async () => {
    const wrapper = mountStrip()
    const active = wrapper.get('[data-testid="tabstrip-tab-pipeline-samples-demo-ts"]')
    const scrollIntoView = vi.fn()
    const element = active.element as HTMLElement
    element.scrollIntoView = scrollIntoView

    await wrapper.setProps({ activeId: 'pipeline:samples/demo.ts' })
    await wrapper.vm.$nextTick()

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
  })

  it('closes a tab from its close button', async () => {
    const wrapper = mountStrip()
    await wrapper.find('button[aria-label="Close demo.ts"]').trigger('click')
    expect(wrapper.emitted('close')).toEqual([['pipeline:samples/demo.ts']])
  })

  it('closes a tab on middle click', async () => {
    const wrapper = mountStrip()
    const tab = wrapper.findAll('[role="tab"]')[1]
    await tab?.trigger('mousedown', { button: 1 })
    expect(wrapper.emitted('close')).toEqual([['pipeline:samples/demo.ts']])
  })

  it('activates a tab on click', async () => {
    const wrapper = mountStrip()
    await wrapper.findAll('[role="tab"]')[2]?.trigger('click')
    expect(wrapper.emitted('activate')).toEqual([['run:abcdef12-3456']])
  })

  it('renders a preview tab title in italic', () => {
    const wrapper = mount(TabStrip, {
      props: {
        tabs: [{ id: 'pipeline:samples/demo.ts', kind: 'doc', title: 'demo.ts', preview: true }],
        activeId: 'pipeline:samples/demo.ts',
      },
    })
    expect(wrapper.find('.truncate').classes()).toContain('italic')
  })

  it('badges a run tab with the uppercase state and its colour', () => {
    const wrapper = mountStrip({ runStates: { 'abcdef12-3456': 'running' } })
    const badge = wrapper.findAll('[role="tab"]')[2]?.find('.uppercase')
    expect(badge?.text()).toBe('RUNNING')
    expect(badge?.classes()).toContain('text-green-400')
  })

  it('lists every tab in the overflow menu', async () => {
    const wrapper = mountStrip()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')
    const items = wrapper.findAll('[role="menuitem"]').slice(0, TABS.length)
    expect(items.map((item) => item.text())).toEqual(['Pipelines', 'demo.ts', 'run abcd'])
  })

  it('shows menu actions after a separator and emits them before closing', async () => {
    const wrapper = mountStrip()
    await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')

    expect(wrapper.findAll('[role="separator"]')).toHaveLength(1)
    const actions = [
      ['close-others', 'Close others'],
      ['close-left', 'Close to the left'],
      ['close-right', 'Close to the right'],
      ['close-all', 'Close all'],
    ] as const

    for (const [action, label] of actions) {
      expect(wrapper.get(`[data-testid="tabstrip-menu-${action}"]`).text()).toBe(label)
    }

    const emitted: string[][] = []
    for (const [action] of actions) {
      if (!wrapper.find('[data-testid="tabstrip-menu"]').exists()) {
        await wrapper.get('[data-testid="tabstrip-menu-button"]').trigger('click')
      }
      await wrapper.get(`[data-testid="tabstrip-menu-${action}"]`).trigger('click')
      emitted.push([action])
      expect(wrapper.find('[data-testid="tabstrip-menu"]').exists()).toBe(false)
    }

    expect(wrapper.emitted('menu-action')).toEqual(emitted)
  })

  it('reorders tabs on drag and drop and emits the full id order', async () => {
    const wrapper = mountStrip()
    const tabs = wrapper.findAll('[role="tab"]')
    for (const tab of tabs) expect(tab.attributes('draggable')).toBe('true')

    await tabs[0]?.trigger('dragstart')
    expect(tabs[0]?.classes()).toContain('opacity-60')
    await tabs[2]?.trigger('dragover')
    expect(tabs[2]?.classes()).toContain('ring-1')
    await tabs[2]?.trigger('drop')

    expect(wrapper.emitted('reorder')).toEqual([
      [['pipeline:samples/demo.ts', 'run:abcdef12-3456', 'view:pipelines']],
    ])
  })

  it('marks dirty tabs with a prop-driven dot, replacing the close on inactive tabs', () => {
    const wrapper = mountStrip({
      dirtyIds: ['view:pipelines', 'pipeline:samples/demo.ts'],
    })

    const activeDot = wrapper.get('[data-testid="tabstrip-dirty-view-pipelines"]')
    expect(activeDot.text()).toBe('●')
    expect(activeDot.attributes('aria-label')).toBe('Unsaved changes')
    expect(activeDot.classes()).toContain('text-amber-500')
    expect(wrapper.get('[data-testid="tabstrip-close-view-pipelines"]').classes()).not.toContain(
      'hidden',
    )

    const inactiveDot = wrapper.get('[data-testid="tabstrip-dirty-pipeline-samples-demo-ts"]')
    expect(inactiveDot.classes()).toContain('group-hover:hidden')
    const inactiveClose = wrapper.get('[data-testid="tabstrip-close-pipeline-samples-demo-ts"]')
    expect(inactiveClose.classes()).toContain('hidden')
    expect(inactiveClose.classes()).toContain('group-hover:block')
    expect(wrapper.find('[data-testid="tabstrip-dirty-run-abcdef12-3456"]').exists()).toBe(false)
  })
})
