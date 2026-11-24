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
