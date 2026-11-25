import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { pipelineTab, runTab, viewTab } from '../workspace/routes'
import TabStrip from './TabStrip.vue'

const TABS = [viewTab('pipelines'), pipelineTab('samples/demo.ts'), runTab('abcdef12-3456')]

/** The dirty-dot slot leaves a whitespace text node between the title and the close glyph. */
function labels(tabs: { text(): string }[]): string[] {
  return tabs.map((tab) => tab.text().replace('×', '').replace(/\s+/g, ' ').trim())
}

function mountStrip(
  overrides: Partial<{ activeId: string; runStates: Record<string, string> }> = {},
) {
  return mount(TabStrip, {
    props: {
      tabs: TABS,
      activeId: overrides.activeId ?? 'view:pipelines',
      runStates: overrides.runStates,
    },
  })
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
    expect(wrapper.find('[data-testid="tabstrip-menu-button"] svg').exists()).toBe(true)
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
    const items = wrapper.findAll('[role="menuitem"]')
    expect(items.map((item) => item.text())).toEqual(['Pipelines', 'demo.ts', 'run abcd'])
  })
})
