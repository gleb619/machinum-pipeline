import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import type { SearchOutcome, SearchResult } from '../lib/search-api'
import SearchBox from './SearchBox.vue'

const mocks = vi.hoisted(() => ({
  fetchSearch: vi.fn(),
  rebuildSearchIndex: vi.fn(),
}))

vi.mock('../lib/search-api', () => ({
  fetchSearch: mocks.fetchSearch,
  rebuildSearchIndex: mocks.rebuildSearchIndex,
}))

const mounted: { unmount(): void }[] = []

function mountBox(props: Record<string, unknown> = {}) {
  const wrapper = mount(SearchBox, { props: { debounceMs: 5, ...props }, attachTo: document.body })
  mounted.push(wrapper)
  return wrapper
}

function doc(id: string, title: string, text = 'body text'): SearchResult {
  return {
    id,
    title,
    snippet: { text, highlights: [] },
    score: 1,
    source: { kind: 'jsonl', ref: `${id}.jsonl`, id },
    mtime: 0,
  }
}

function ok(results: SearchResult[]): SearchOutcome {
  return {
    status: 'ok',
    response: {
      tookMs: 1,
      degraded: false,
      index: { version: 1, builtAt: '2026-01-01T00:00:00.000Z', docCount: results.length },
      results,
    },
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  mocks.fetchSearch.mockReset()
  mocks.rebuildSearchIndex.mockReset()
})

describe('SearchBox', () => {
  it('loads recent documents on focus and renders ranked results', async () => {
    mocks.fetchSearch.mockResolvedValue(ok([doc('a', 'Beginning'), doc('b', 'Ending')]))
    const wrapper = mountBox()
    await wrapper.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()

    expect(mocks.fetchSearch).toHaveBeenCalledWith('', { recent: true, limit: 8 })
    const rows = wrapper.findAll('[data-testid="search-result"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.get('[data-testid="search-result-title"]').text()).toBe('Beginning')
    expect(rows[0]?.get('[data-testid="search-result-source"]').text()).toBe('jsonl')
  })

  it('debounces typing and sends the trimmed-to-last keystroke query once', async () => {
    mocks.fetchSearch.mockResolvedValue(ok([doc('a', 'Salt')]))
    const wrapper = mountBox()
    const input = wrapper.get('[data-testid="search-input"]')

    await input.setValue('sal')
    await input.setValue('salt')
    expect(mocks.fetchSearch).not.toHaveBeenCalled()

    await sleep(30)
    await flushPromises()
    expect(mocks.fetchSearch).toHaveBeenCalledTimes(1)
    expect(mocks.fetchSearch).toHaveBeenCalledWith('salt', { limit: 8 })
  })

  it('navigates with arrows and selects the highlighted result on Enter', async () => {
    mocks.fetchSearch.mockResolvedValue(ok([doc('a', 'A'), doc('b', 'B'), doc('c', 'C')]))
    const wrapper = mountBox()
    const input = wrapper.get('[data-testid="search-input"]')
    await input.trigger('focus')
    await flushPromises()

    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe('search-result-1')
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(input.attributes('aria-activedescendant')).toBe('search-result-0')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')?.[0]?.[0]).toMatchObject({ id: 'b' })
    expect(wrapper.find('[data-testid="search-results"]').exists()).toBe(false)
  })

  it('closes the dropdown on Escape', async () => {
    mocks.fetchSearch.mockResolvedValue(ok([doc('a', 'A')]))
    const wrapper = mountBox()
    const input = wrapper.get('[data-testid="search-input"]')
    await input.trigger('focus')
    await flushPromises()
    expect(wrapper.find('[data-testid="search-results"]').exists()).toBe(true)

    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="search-results"]').exists()).toBe(false)
  })

  it('focuses the input when / is pressed outside a form field', async () => {
    mocks.fetchSearch.mockResolvedValue(ok([]))
    const wrapper = mountBox()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="search-input"]').element)
  })

  it('ignores / typed into a form field', async () => {
    const wrapper = mountBox()
    const other = document.createElement('input')
    document.body.append(other)
    other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    await flushPromises()

    expect(document.activeElement).not.toBe(wrapper.get('[data-testid="search-input"]').element)
    other.remove()
  })

  it('shows the not-built hint and starts a rebuild when allowed', async () => {
    mocks.fetchSearch.mockResolvedValue({ status: 'not-built' })
    mocks.rebuildSearchIndex.mockResolvedValue({ runId: 'run-1' })
    const wrapper = mountBox({ canRebuild: true })
    await wrapper.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()

    expect(wrapper.get('[data-testid="search-not-built"]').text()).toContain(TEXT.searchNotBuilt)
    await wrapper.get('[data-testid="search-rebuild"]').trigger('click')
    await flushPromises()

    expect(mocks.rebuildSearchIndex).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('rebuilt')?.[0]).toEqual(['run-1'])
  })

  it('hides the rebuild CTA when the host opts out or is offline', async () => {
    mocks.fetchSearch.mockResolvedValue({ status: 'not-built' })
    const plain = mountBox()
    await plain.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()
    expect(plain.find('[data-testid="search-rebuild"]').exists()).toBe(false)

    const offline = mountBox({ canRebuild: true, offline: true })
    await offline.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()
    expect(offline.get('[data-testid="search-rebuild"]').attributes('disabled')).toBeDefined()
  })

  it('renders snippet highlights as marks without v-html', async () => {
    const hit = doc('a', 'A', 'The beginning of salt')
    hit.snippet.highlights = [{ start: 4, end: 13 }]
    mocks.fetchSearch.mockResolvedValue(ok([hit]))
    const wrapper = mountBox()
    await wrapper.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()

    expect(wrapper.get('[data-testid="search-result-snippet"] mark').text()).toBe('beginning')
  })

  it('reports an unreachable API instead of throwing', async () => {
    mocks.fetchSearch.mockResolvedValue({ status: 'error', message: 'boom' })
    const wrapper = mountBox()
    await wrapper.get('[data-testid="search-input"]').trigger('focus')
    await flushPromises()

    expect(wrapper.get('[data-testid="search-error"]').text()).toContain(TEXT.searchUnavailable)
    expect(wrapper.text()).toContain('boom')
  })
})
