import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { RunStepTrace } from '../lib/chrome-api'
import { type RunEventLine, parseRunEventLine } from '../lib/run-events'
import RunItemInspector from './RunItemInspector.vue'

const TRACE: RunStepTrace = {
  stepId: 'demo#1',
  name: 'parse',
  index: 0,
  type: 'tool',
  state: 'done',
  before: { id: 'e1', item: { chapterId: 'ch-1' }, meta: {}, variables: [] },
  after: {
    id: 'e2',
    item: { chapterId: 'ch-1' },
    items: [{ chapterId: 'ch-1' }, { chapterId: 'ch-2' }],
    meta: {},
    variables: [],
  },
}

/** `POST /api/runs/:id/items` appends these envelopes to `events.jsonl`. */
function pushed(items: unknown[]): RunEventLine[] {
  const payload = { items, stepId: 'demo#1', meta: { source: 'http' } }
  return [parseRunEventLine(JSON.stringify(payload), 0, null)]
}

function mountInspector(
  props: Partial<{ stepId: string | null; trace: RunStepTrace | null; lines: RunEventLine[] }> = {},
) {
  return mount(RunItemInspector, {
    props: { runId: 'r1', stepId: null, trace: null, lines: [], ...props },
  })
}

describe('RunItemInspector', () => {
  it('stays collapsed until a step is selected and opens with it', async () => {
    const wrapper = mountInspector()
    expect(wrapper.get('[data-testid="run-item-toggle"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="run-item-body"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="run-item-summary"]').text()).toBe('No run selected.')

    await wrapper.setProps({ stepId: 'demo#1', trace: TRACE })
    expect(wrapper.get('[data-testid="run-item-toggle"]').attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('[data-testid="run-item-body"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="run-item-summary"]').text()).toContain('in 1')
    expect(wrapper.get('[data-testid="run-item-summary"]').text()).toContain('out 2')

    await wrapper.setProps({ stepId: null })
    expect(wrapper.find('[data-testid="run-item-body"]').exists()).toBe(false)
  })

  it('lists the traced items in/out and renders the selected payload', async () => {
    const wrapper = mountInspector({
      stepId: 'demo#1',
      trace: TRACE,
      lines: pushed([{ id: 'p9' }]),
    })
    const rows = wrapper.findAll('li')
    // In/out come from the traced exchanges, the push row from the stream; labels prefer ids.
    expect(rows.map((row) => [row.get('span').text(), row.get('button').text()])).toEqual([
      ['in', 'ch-1'],
      ['out', 'ch-1'],
      ['out', 'ch-2'],
      ['push', 'p9'],
    ])

    await rows[3]?.get('button').trigger('click')
    expect(wrapper.get('[data-testid="run-item-payload"]').text()).toContain('"id": "p9"')
  })

  it('pages the list and jumps to first/last', async () => {
    const items = Array.from({ length: 25 }, (_, index) => ({ id: `i${index}` }))
    const wrapper = mountInspector({ stepId: 'demo#1', trace: TRACE, lines: pushed(items) })
    // 3 traced rows + 25 pushed rows: 28 items over two pages of 20.
    expect(wrapper.get('[data-testid="run-item-page"]').text()).toBe('1 / 2')
    expect(wrapper.findAll('li')).toHaveLength(20)
    expect(wrapper.get('[data-testid="run-item-prev"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="run-item-next"]').trigger('click')
    expect(wrapper.get('[data-testid="run-item-page"]').text()).toBe('2 / 2')
    expect(wrapper.findAll('li')).toHaveLength(8)
    expect(wrapper.get('[data-testid="run-item-next"]').attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="run-item-first"]').trigger('click')
    expect(wrapper.get('[data-testid="run-item-page"]').text()).toBe('1 / 2')

    await wrapper.get('[data-testid="run-item-last"]').trigger('click')
    expect(wrapper.get('[data-testid="run-item-page"]').text()).toBe('2 / 2')
    // last also selects the final item, so its payload is on screen.
    expect(wrapper.get('[data-testid="run-item-payload"]').text()).toContain('"id": "i24"')
  })

  it('says the step recorded no items', async () => {
    const wrapper = mountInspector({ stepId: 'demo#1', trace: null })
    expect(wrapper.get('[data-testid="run-item-summary"]').text()).toContain('in 0')
    expect(wrapper.get('[data-testid="run-item-none"]').text()).toContain(
      'No items recorded for this step.',
    )
    expect(wrapper.find('[data-testid="run-item-next"]').exists()).toBe(false)
  })
})
