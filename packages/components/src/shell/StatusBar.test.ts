import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { TEXT } from '../lib/contract'
import StatusBar from './StatusBar.vue'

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

  it('shows the SSE marker and the cursor on the right', () => {
    const wrapper = mount(StatusBar, { props: { sse: true, cursor: { line: 3, col: 7 } } })
    expect(wrapper.text()).toContain('SSE ●')
    expect(wrapper.text()).toContain('Ln 3, Col 7')

    const offline = mount(StatusBar, { props: { sse: false } })
    expect(offline.text()).toContain('SSE ○')
  })
})
