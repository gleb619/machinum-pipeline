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

  it('renders a GFM pipe table with inline cell styles', () => {
    const markdown = [
      '| Name | Value |',
      '| --- | ---: |',
      '| **alpha** | `1` |',
      '| beta | 2 |',
    ].join('\n')
    const wrapper = mount(MarkdownLog, { props: { markdown } })

    expect(wrapper.get('table').attributes('data-testid')).toBe('markdown-table')
    expect(wrapper.findAll('thead th').map((cell) => cell.text())).toEqual(['Name', 'Value'])
    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.findAll('td').map((cell) => cell.text())).toEqual(['alpha', '1'])
    expect(rows[0]?.get('td strong').text()).toBe('alpha')
    expect(rows[0]?.get('td code').text()).toBe('1')
    expect(wrapper.find('p').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders links only for http, https, anchor and relative targets', () => {
    const markdown = [
      '[web](https://example.com/book)',
      '',
      '[toc](#chapter-1)',
      '',
      '[local](chapters/chapter1.md)',
      '',
      '[unsafe](javascript:alert)',
      '',
      '[mail](mailto:someone@example.com)',
    ].join('\n')
    const wrapper = mount(MarkdownLog, { props: { markdown } })

    const hrefs = wrapper.findAll('a').map((anchor) => anchor.attributes('href'))
    expect(hrefs).toEqual(['https://example.com/book', '#chapter-1', 'chapters/chapter1.md'])
    expect(wrapper.get('a[href="https://example.com/book"]').text()).toBe('web')
    expect(wrapper.text()).toContain('[unsafe](javascript:alert)')
    expect(wrapper.text()).toContain('[mail](mailto:someone@example.com)')
    wrapper.unmount()
  })

  it('renders blockquotes with nested inline styles and a rule for a thematic break', () => {
    const markdown = ['> Quoted **text** and `code`.', '>', '> > Nested quote.', '', '---'].join(
      '\n',
    )
    const wrapper = mount(MarkdownLog, { props: { markdown } })

    const quote = wrapper.get('blockquote')
    expect(quote.classes()).toEqual(expect.arrayContaining(['border-l-4']))
    expect(quote.get('strong').text()).toBe('text')
    expect(quote.get('code').text()).toBe('code')
    expect(quote.get('blockquote').text()).toContain('Nested quote.')
    expect(wrapper.find('hr').exists()).toBe(true)
    wrapper.unmount()
  })

  it('escapes HTML inside table cells', () => {
    const markdown = ['| Tag |', '| --- |', '| <b>bold</b> |'].join('\n')
    const wrapper = mount(MarkdownLog, { props: { markdown } })

    expect(wrapper.find('td b').exists()).toBe(false)
    expect(wrapper.get('td').text()).toBe('<b>bold</b>')
    wrapper.unmount()
  })
})
