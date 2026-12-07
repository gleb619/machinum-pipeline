import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChapterComparePane from './ChapterComparePane.vue'

const LEFT = {
  path: 'chapters/normalized/chapter1.md',
  label: 'EN',
  text: '# Chapter 1\n\nEnglish body.\n',
}

const RIGHT = {
  path: 'chapters/ru/chapter1.md',
  label: 'RU',
  text: '# Глава 1\n\nРусский текст.\n',
}

function pane() {
  return mount(ChapterComparePane, { props: { left: LEFT, right: RIGHT } })
}

function setMetrics(element: HTMLElement, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight })
}

describe('ChapterComparePane', () => {
  it('renders two labelled markdown panes and stacks under md', () => {
    const wrapper = pane()

    expect(wrapper.find('[data-testid="file-view-compare-pane"]').exists()).toBe(true)
    expect(wrapper.get('#file-view-compare-left').text()).toContain('English body.')
    expect(wrapper.get('#file-view-compare-right').text()).toContain('Русский текст.')
    expect(wrapper.get('#file-view-compare-left').classes()).toContain('overflow-auto')
    expect(wrapper.get('.grid').classes()).toEqual(
      expect.arrayContaining(['grid-cols-1', 'md:grid-cols-2']),
    )
    wrapper.unmount()
  })

  it('synchronizes proportional scroll and stops when sync is off', async () => {
    const wrapper = pane()
    const left = wrapper.get('#file-view-compare-left')
    const right = wrapper.get('#file-view-compare-right')
    setMetrics(left.element as HTMLElement, 1_000, 200)
    setMetrics(right.element as HTMLElement, 500, 100)

    left.element.scrollTop = 400
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)

    const toggle = wrapper.get('[data-testid="file-view-sync-scroll"]')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-pressed')).toBe('false')

    left.element.scrollTop = 600
    await left.trigger('scroll')
    expect(right.element.scrollTop).toBe(200)
    wrapper.unmount()
  })
})
