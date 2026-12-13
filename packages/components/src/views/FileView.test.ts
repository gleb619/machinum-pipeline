import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fsFile } from '../lib/api'
import { resolveChapterCounterpart } from '../lib/file-view'
import FileView from './FileView.vue'

vi.mock('../lib/api', () => ({ fsFile: vi.fn() }))

const fsFileMock = vi.mocked(fsFile)

const ENGLISH = '# Chapter 1\n\nEnglish body.\n'
const RUSSIAN = '# Глава 1\n\nРусский текст.\n'

function served(path: string, text: string, truncated = false) {
  const size = new TextEncoder().encode(text).byteLength
  return { path, text, offset: 0, nextOffset: truncated ? size : null, size, truncated }
}

beforeEach(() => {
  fsFileMock.mockReset()
  fsFileMock.mockImplementation(async (path) => {
    if (path === 'chapters/normalized/chapter1.md') {
      return served(path, ENGLISH)
    }
    if (path === 'chapters/ru/chapter1.md') {
      return served(path, RUSSIAN)
    }
    throw new Error(`Missing ${path}`)
  })
})

describe('FileView JSON', () => {
  it('opens vocabulary-like JSON in table mode and switches to tree and raw', async () => {
    const vocabulary = {
      version: 1,
      terms: [
        { term: 'nadia', count: 17, chapters: [1, 2, 3] },
        { term: 'doyle', count: 8, chapters: [1, 2, 3] },
      ],
    }
    fsFileMock.mockResolvedValueOnce(
      served('chapters/schema/vocabulary.json', JSON.stringify(vocabulary)),
    )

    const wrapper = mount(FileView, { props: { path: 'chapters/schema/vocabulary.json' } })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="file-view-path"]').text()).toBe(
      'chapters/schema/vocabulary.json',
    )
    expect(wrapper.get('[data-testid="file-mode-table"]').attributes('aria-pressed')).toBe('true')
    expect(
      wrapper.get('[data-testid="file-json-table"]').findAll('[data-testid="file-table-row"]'),
    ).toHaveLength(2)

    await wrapper.get('[data-testid="file-mode-tree"]').trigger('click')
    expect(wrapper.get('[data-testid="file-mode-tree"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('[data-testid="json-tree"]').exists()).toBe(true)

    await wrapper.get('[data-testid="file-mode-raw"]').trigger('click')
    expect(wrapper.get('[data-testid="file-mode-raw"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="file-view-raw"]').text()).toContain('"term":"nadia"')
    wrapper.unmount()
  })

  it('shows a parse error with raw text', async () => {
    fsFileMock.mockResolvedValueOnce(served('broken.json', '{bad'))

    const wrapper = mount(FileView, { props: { path: 'broken.json' } })
    await flushPromises()

    expect(wrapper.get('[data-testid="file-view-parse-error"]').text().length).toBeGreaterThan(0)
    expect(wrapper.get('[data-testid="file-view-raw"]').text()).toBe('{bad')
    expect(wrapper.get('[data-testid="file-mode-raw"]').attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })
})

describe('FileView markdown', () => {
  it('shows the YAML header and renders the markdown body', async () => {
    fsFileMock.mockResolvedValueOnce(
      served(
        'docs/chapter.md',
        '---\ntitle: Chapter 1\nnumber: 1\n---\n# Chapter 1\n\nBody **bold**.\n',
      ),
    )

    const wrapper = mount(FileView, { props: { path: 'docs/chapter.md' } })
    await flushPromises()

    expect(wrapper.get('[data-testid="file-mode-rendered"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.get('[data-testid="file-yaml-header"]').text()).toContain('title: Chapter 1')
    expect(wrapper.get('[data-testid="markdown-log"]').get('h1').text()).toBe('Chapter 1')
    expect(wrapper.get('[data-testid="markdown-log"]').text()).toContain('Body bold.')
    wrapper.unmount()
  })
})

describe('FileView truncated files', () => {
  it('appends the next slice on Load more and clears the marker at EOF', async () => {
    const first = 'x'.repeat(262_144)
    fsFileMock.mockResolvedValueOnce({
      path: 'big.log',
      text: first,
      offset: 0,
      nextOffset: first.length,
      size: 300_000,
      truncated: true,
    })

    const wrapper = mount(FileView, { props: { path: 'big.log' } })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-view-truncated"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="file-view-full-cap"]').exists()).toBe(false)

    fsFileMock.mockResolvedValueOnce({
      path: 'big.log',
      text: 'y'.repeat(37_856),
      offset: 262_144,
      nextOffset: null,
      size: 300_000,
      truncated: false,
    })
    await wrapper.get('[data-testid="file-view-load-more"]').trigger('click')
    await flushPromises()

    expect(fsFileMock).toHaveBeenLastCalledWith('big.log', { offset: 262_144, limit: 1_048_576 })
    expect(wrapper.get('[data-testid="file-view-text"]').text()).toHaveLength(300_000)
    expect(wrapper.find('[data-testid="file-view-truncated"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="file-view-load-more"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('stops at the 2 MiB cap instead of growing without bound', async () => {
    const text = 'x'.repeat(2 * 1024 * 1024)
    fsFileMock.mockResolvedValueOnce({
      path: 'huge.log',
      text,
      offset: 0,
      nextOffset: text.length,
      size: 5 * 1024 * 1024,
      truncated: true,
    })

    const wrapper = mount(FileView, { props: { path: 'huge.log' } })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-view-load-more"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="file-view-full-cap"]').text()).toContain(
      'full file exceeds 2 MiB',
    )
    wrapper.unmount()
  })
})

describe('FileView chapter comparison', () => {
  it('opens the RU counterpart and synchronizes proportional scroll', async () => {
    const wrapper = mount(FileView, {
      props: { path: 'chapters/normalized/chapter1.md' },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-view-compare"]').exists()).toBe(true)
    await wrapper.get('[data-testid="file-view-compare"]').trigger('click')
    await flushPromises()

    expect(fsFileMock).toHaveBeenLastCalledWith('chapters/ru/chapter1.md')
    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(true)
    expect(wrapper.get('#file-view-compare-left').text()).toContain('English body.')
    expect(wrapper.get('#file-view-compare-right').text()).toContain('Русский текст.')

    const left = wrapper.get('#file-view-compare-left')
    const right = wrapper.get('#file-view-compare-right')
    Object.defineProperty(left.element, 'scrollHeight', { configurable: true, value: 1_000 })
    Object.defineProperty(left.element, 'clientHeight', { configurable: true, value: 200 })
    Object.defineProperty(right.element, 'scrollHeight', { configurable: true, value: 500 })
    Object.defineProperty(right.element, 'clientHeight', { configurable: true, value: 100 })

    left.element.scrollTop = 400
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)

    const sync = wrapper.get('[data-testid="file-view-sync-scroll"]')
    expect(sync.attributes('aria-pressed')).toBe('true')
    await sync.trigger('click')
    expect(sync.attributes('aria-pressed')).toBe('false')

    left.element.scrollTop = 600
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)

    await wrapper.get('[data-testid="file-view-compare-close"]').trigger('click')
    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('emits the resolved counterpart for the workspace compare action', async () => {
    const wrapper = mount(FileView, {
      props: { path: 'chapters/normalized/chapter1.md' },
    })
    await flushPromises()

    await wrapper.get('[data-testid="file-view-compare-workspace"]').trigger('click')
    await flushPromises()

    expect(wrapper.emitted('open-compare')).toEqual([
      [{ path: 'chapters/ru/chapter1.md', label: 'RU' }],
    ])
    wrapper.unmount()
  })

  it('resolves counterparts in preference order and reports none', async () => {
    const exists = vi.fn(async (path: string) => {
      if (path === 'chapters/ru/chapter1.md') return { path }
      throw new Error('Missing')
    })

    await expect(
      resolveChapterCounterpart('chapters/normalized/chapter1.md', exists),
    ).resolves.toEqual({ path: 'chapters/ru/chapter1.md', label: 'RU' })
    expect(exists).toHaveBeenCalledTimes(1)

    await expect(
      resolveChapterCounterpart('chapters/prepared/chapter9.md', async () => {
        throw new Error('Missing')
      }),
    ).resolves.toBeNull()
  })

  it('shows an inline error when no counterpart loads', async () => {
    fsFileMock.mockImplementation(async (path) => {
      if (path === 'chapters/prepared/chapter1.md') {
        return served(path, ENGLISH)
      }
      throw new Error('Missing counterpart')
    })

    const wrapper = mount(FileView, { props: { path: 'chapters/prepared/chapter1.md' } })
    await flushPromises()
    await wrapper.get('[data-testid="file-view-compare"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="file-view-compare-error"]').text()).toContain(
      'No chapter counterpart found.',
    )
    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('FileView path changes', () => {
  it('resets the mode and comparison state', async () => {
    fsFileMock.mockImplementation(async (path) => {
      if (path === 'chapters/schema/vocabulary.json') {
        return served(path, '{"terms":[{"term":"nadia"}]}')
      }
      if (path === 'chapters/normalized/chapter1.md') {
        return served(path, ENGLISH)
      }
      if (path === 'chapters/ru/chapter1.md') {
        return served(path, RUSSIAN)
      }
      if (path === 'docs/notes.md') {
        return served(path, '# Notes\n')
      }
      throw new Error(`Missing ${path}`)
    })

    const wrapper = mount(FileView, { props: { path: 'chapters/schema/vocabulary.json' } })
    await flushPromises()
    await wrapper.get('[data-testid="file-mode-raw"]').trigger('click')
    expect(wrapper.get('[data-testid="file-mode-raw"]').attributes('aria-pressed')).toBe('true')

    await wrapper.setProps({ path: 'chapters/normalized/chapter1.md' })
    await flushPromises()
    expect(wrapper.get('[data-testid="file-mode-rendered"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(wrapper.find('[data-testid="file-view-raw"]').exists()).toBe(false)

    await wrapper.get('[data-testid="file-view-compare"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(true)

    await wrapper.setProps({ path: 'docs/notes.md' })
    await flushPromises()
    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
