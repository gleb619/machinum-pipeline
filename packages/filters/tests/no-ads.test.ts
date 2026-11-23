import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://no-ads', () => {
  it('drops patronage and donation banners', () => {
    for (const item of [
      'Support me on Patreon!',
      'Support the author on ko-fi',
      'Buy me a coffee: ko-fi.com/someone',
      'Ko-fi: ko-fi.com/someone',
      'Please support us on PayPal',
      'Thank you to my patrons!',
      'Join our Discord for updates',
    ]) {
      expect(keeps('filter://no-ads', item), `no-ads should drop ${JSON.stringify(item)}`).toBe(
        false,
      )
    }
  })

  it('drops advanced-chapter, early-access and site-visit banners', () => {
    for (const item of [
      'Advanced chapters at my patreon',
      'Advanced chapters at example.com',
      'Read ahead on Patreon',
      'Read the latest chapters at example.com',
      'Continue reading at our site',
      'Visit our site for more',
      'Check out my Patreon',
      'Early access available now',
      'Exclusive chapters on Patreon',
      'Sponsored by Example Corp',
    ]) {
      expect(keeps('filter://no-ads', item), `no-ads should drop ${JSON.stringify(item)}`).toBe(
        false,
      )
    }
  })

  it('matches case-insensitively', () => {
    expect(keeps('filter://no-ads', 'SUPPORT ME ON PATREON')).toBe(false)
    expect(keeps('filter://no-ads', 'patreon.com/someone')).toBe(false)
  })

  it('keeps ordinary prose', () => {
    for (const item of [
      'He walked to the window.',
      'She read more books than anyone.',
      'The patron saint of travelers watched over them.',
      'This chapter is exclusive content.',
      'They sponsored the village festival every year.',
      'Read more here.',
      'Continue reading the letter.',
    ]) {
      expect(keeps('filter://no-ads', item), `no-ads should keep ${JSON.stringify(item)}`).toBe(
        true,
      )
    }
  })

  it('keeps long paragraphs that merely mention a platform', () => {
    const paragraph =
      'She remembered the long evenings at the café where her friends argued about art and money, ' +
      'and someone mentioned Patreon once, in passing, before the conversation drifted to the war.'
    expect(keeps('filter://no-ads', paragraph)).toBe(true)
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [42, null, undefined, false, {}, []]) {
      expect(keeps('filter://no-ads', item), `no-ads should drop ${String(item)}`).toBe(false)
    }
  })
})
