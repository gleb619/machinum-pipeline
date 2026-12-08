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

function vocabularyTable(rowCount: number): JsonTableData {
  return {
    path: 'terms',
    columns: ['term', 'count'],
    rows: Array.from({ length: rowCount }, (_, index) => ({
      term: `term-${String(index).padStart(5, '0')}`,
      count: rowCount - index,
    })),
  }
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

  it('renders at most 100 rows of a large table and reports the total row count', () => {
    const wrapper = mount(JsonDataTable, { props: { data: vocabularyTable(5_000) } })

    const rendered = wrapper.findAll('[data-testid="file-table-row"]')
    expect(rendered.length).toBeGreaterThan(0)
    expect(rendered.length).toBeLessThanOrEqual(100)
    expect(rendered[0]?.text()).toContain('term-00000')
    expect(wrapper.get('[data-testid="file-table-row-count"]').text()).toContain('5,000 rows')
    wrapper.unmount()
  })

  it('sorts the full dataset, not only the rendered window', async () => {
    const data = vocabularyTable(5_000)
    const wrapper = mount(JsonDataTable, { props: { data } })

    await wrapper.get('[data-testid="file-table-sort-count"]').trigger('click')
    const ascending = wrapper.findAll('[data-testid="file-table-row"]')
    expect(ascending.length).toBeLessThanOrEqual(100)
    expect(ascending[0]?.text()).toContain('term-04999')

    await wrapper.get('[data-testid="file-table-sort-count"]').trigger('click')
    const descending = wrapper.findAll('[data-testid="file-table-row"]')
    expect(descending[0]?.text()).toContain('term-00000')

    expect(data.rows[0]?.term).toBe('term-00000')
    wrapper.unmount()
  })

  it('keeps equal sort keys in their original order', async () => {
    const data: JsonTableData = {
      path: 'terms',
      columns: ['term', 'count'],
      rows: [
        { term: 'beta', count: 1 },
        { term: 'alpha', count: 1 },
        { term: 'gamma', count: 1 },
      ],
    }
    const wrapper = mount(JsonDataTable, { props: { data } })

    await wrapper.get('[data-testid="file-table-sort-count"]').trigger('click')
    const terms = wrapper
      .findAll('[data-testid="file-table-row"]')
      .map((row) => row.findAll('td')[0]?.text())
    expect(terms).toEqual(['beta', 'alpha', 'gamma'])
    wrapper.unmount()
  })
})
