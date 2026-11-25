import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MarkdownLog from './MarkdownLog.vue'

const MARKDOWN = [
  '# Run abcdef12',
  '',
  'Intro **bold** and `inline`.',
  '',
  '- source',
  '  - tool',
  '',
  '## Log',
  '',
  '```text',
  '<script>alert("x")</script>',
  '**literal**',
  '```',
].join('\n')

describe('MarkdownLog', () => {
  it('renders headings, paragraphs, lists, inline styles and fenced code', () => {
    const wrapper = mount(MarkdownLog, { props: { markdown: MARKDOWN } })

    expect(wrapper.get('[data-testid="markdown-log"]').classes()).toEqual(
      expect.arrayContaining(['text-xs', 'leading-relaxed']),
    )
    expect(wrapper.get('h1').text()).toBe('Run abcdef12')
    expect(wrapper.get('h2').text()).toBe('Log')
    expect(wrapper.get('p strong').text()).toBe('bold')
    expect(wrapper.get('p code').text()).toBe('inline')
    expect(wrapper.findAll('li').map((item) => item.text())).toEqual(['source', 'tool'])
    expect(wrapper.findAll('li')[1]?.attributes('style')).toContain('padding-left: 14px')

    const block = wrapper.get('pre')
    expect(block.classes()).toEqual(
      expect.arrayContaining(['bg-white', 'border', 'font-mono', 'overflow-auto']),
    )
    expect(block.get('code').text()).toContain('<script>alert("x")</script>')
    expect(block.get('code').text()).toContain('**literal**')
    expect(block.find('strong').exists()).toBe(false)
    wrapper.unmount()
  })

  it('escapes HTML instead of rendering it', () => {
    const wrapper = mount(MarkdownLog, { props: { markdown: MARKDOWN } })

    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.html()).toContain('&lt;script&gt;')
    expect(wrapper.html()).not.toContain('<script>')
    wrapper.unmount()
  })

  it('renders an empty document without throwing', () => {
    const wrapper = mount(MarkdownLog, { props: { markdown: '' } })
    expect(wrapper.get('[data-testid="markdown-log"]').text()).toBe('')
    wrapper.unmount()
  })
})
