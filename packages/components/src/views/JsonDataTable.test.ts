import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { JsonTableData } from '../lib/file-view'
import JsonDataTable from './JsonDataTable.vue'

const DATA: JsonTableData = {
  path: 'terms',
  columns: ['term', 'count', 'chapters', 'meta'],
  rows: [
    { term: 'nadia', count: 17, chapters: [1, 2, 3], meta: { kind: 'proper' } },
    { term: 'doyle', count: 8, chapters: [1, 2, 3], meta: { kind: 'proper' } },
  ],
}

describe('JsonDataTable', () => {
  it('renders a semantic table with scalar and compact branch cells', () => {
    const wrapper = mount(JsonDataTable, { props: { data: DATA } })

    expect(wrapper.get('[data-testid="file-json-table"]').element.tagName).toBe('TABLE')
    const rows = wrapper.findAll('[data-testid="file-table-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.text()).toContain('nadia')
    expect(rows[0]?.text()).toContain('17')
    expect(rows[0]?.text()).toContain('[3]')
    expect(rows[0]?.text()).toContain('{1}')
    wrapper.unmount()
  })

  it('sorts rows when a column header is clicked', async () => {
    const wrapper = mount(JsonDataTable, { props: { data: DATA } })
    const header = wrapper.get('[data-testid="file-table-sort-count"]')

    await header.trigger('click')
    expect(wrapper.get('[data-testid="file-table-sort-count"]').element).toBe(header.element)
    expect(wrapper.get('th[aria-sort="ascending"]').text()).toContain('count')
    expect(wrapper.findAll('[data-testid="file-table-row"]')[0]?.text()).toContain('doyle')

    await header.trigger('click')
    expect(wrapper.get('th[aria-sort="descending"]').text()).toContain('count')
    expect(wrapper.findAll('[data-testid="file-table-row"]')[0]?.text()).toContain('nadia')
    wrapper.unmount()
  })
})
