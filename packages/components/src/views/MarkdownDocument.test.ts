import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MarkdownDocument from './MarkdownDocument.vue'

describe('MarkdownDocument', () => {
  it('shows a collapsible YAML header and renders the body', () => {
    const wrapper = mount(MarkdownDocument, {
      props: {
        text: '---\ntitle: Chapter 1\nnumber: 1\n---\n# Chapter 1\n\nBody **bold**.\n',
      },
    })

    const header = wrapper.get('[data-testid="file-yaml-header"]')
    expect(header.element.tagName).toBe('DETAILS')
    expect(header.attributes('open')).toBeDefined()
    expect(wrapper.get('[data-testid="file-yaml-header-text"]').text()).toContain(
      'title: Chapter 1',
    )
    expect(wrapper.get('[data-testid="markdown-log"]').get('h1').text()).toBe('Chapter 1')
    expect(wrapper.get('[data-testid="markdown-log"]').text()).toContain('Body bold.')
    expect(wrapper.find('[data-testid="file-yaml-header"] pre').text()).not.toContain('---')
    wrapper.unmount()
  })

  it('renders plain markdown without a header', () => {
    const wrapper = mount(MarkdownDocument, { props: { text: '# Chapter 2\n\nText.' } })

    expect(wrapper.find('[data-testid="file-yaml-header"]').exists()).toBe(false)
    expect(wrapper.get('h1').text()).toBe('Chapter 2')
    wrapper.unmount()
  })

  it('renders a compiled book TOC as links and chapter separators as rules', () => {
    const text = [
      '---',
      'title: The Quiet Frequency',
      'chapterCount: 2',
      '---',
      '',
      '## Table of Contents',
      '',
      '- [Chapter 1](#chapter-1)',
      '- [Chapter 2](#chapter-2)',
      '',
      '---',
      '',
      '# Chapter 1',
      '',
      'Body.',
    ].join('\n')
    const wrapper = mount(MarkdownDocument, { props: { text } })

    expect(wrapper.get('[data-testid="file-yaml-header"]').text()).toContain(
      'title: The Quiet Frequency',
    )
    expect(wrapper.get('a[href="#chapter-1"]').text()).toBe('Chapter 1')
    expect(wrapper.get('a[href="#chapter-2"]').text()).toBe('Chapter 2')
    expect(wrapper.find('hr').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('[Chapter 1](#chapter-1)')
    wrapper.unmount()
  })
})
