import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://no-url', () => {
  it('drops bare URLs in their common forms', () => {
    for (const item of [
      'https://example.com',
      'http://example.com/chapter/12',
      'www.example.com',
      'www.example.com/story?id=7',
      '  https://example.com/a/b  ',
    ]) {
      expect(keeps('filter://no-url', item), `no-url should drop ${JSON.stringify(item)}`).toBe(
        false,
      )
    }
  })

  it('drops Markdown and HTML image/link constructs', () => {
    for (const item of [
      '![cover](https://cdn.example.com/cover.jpg)',
      '[link](https://example.com)',
      '<img src="https://cdn.example.com/a.png">',
      '<a href="https://example.com">read</a>',
      '[Image: cover]',
      '(Image: cover)',
      '[illustration — map]',
    ]) {
      expect(keeps('filter://no-url', item), `no-url should drop ${JSON.stringify(item)}`).toBe(
        false,
      )
    }
  })

  it('drops Discord and Telegram invites', () => {
    for (const item of [
      'discord.gg/abc123',
      'Join: https://discord.gg/abc123',
      'https://discord.com/invite/xyz',
      't.me/somechannel',
      'https://telegram.me/another',
    ]) {
      expect(keeps('filter://no-url', item), `no-url should drop ${JSON.stringify(item)}`).toBe(
        false,
      )
    }
  })

  it('drops lines whose non-space content is mostly a link', () => {
    expect(keeps('filter://no-url', 'Read more at https://example.com/blah')).toBe(false)
    expect(keeps('filter://no-url', 'See [the docs](https://docs.example.com) for details')).toBe(
      false,
    )
  })

  it('keeps prose that merely mentions or wraps a link', () => {
    for (const item of [
      'The quick brown fox jumps over the lazy dog.',
      'The link was https://example.com and the story continued far beyond it.',
      'Picture this: a dark room.',
      'The picture was on the wall.',
      'Visit the old house on the hill.',
    ]) {
      expect(keeps('filter://no-url', item), `no-url should keep ${JSON.stringify(item)}`).toBe(
        true,
      )
    }
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [123, null, undefined, true, {}, []]) {
      expect(keeps('filter://no-url', item), `no-url should drop ${String(item)}`).toBe(false)
    }
  })
})
