import { describe, expect, it } from 'vitest'
import '../src/index.js'
import { keeps } from './helpers.js'

describe('filter://no-boilerplate', () => {
  it('drops chapter-end markers', () => {
    for (const item of [
      'Chapter end',
      'Chapter End',
      '[Chapter End]',
      'The end of the chapter',
      'The chapter ends',
      'Chapter complete',
    ]) {
      expect(
        keeps('filter://no-boilerplate', item),
        `boilerplate should drop ${JSON.stringify(item)}`,
      ).toBe(false)
    }
  })

  it('drops mistake-reporting and translation credits', () => {
    for (const item of [
      'Report mistakes',
      'Report a typo',
      'Please report any typos',
      'Found a mistake?',
      'Translated by Someone',
      'Edited by Another',
      'Translation group: Night Owls',
      'This chapter was translated by hand.',
      'Read the latest chapters at example.com',
      'All rights reserved',
      '© 2024 Example',
    ]) {
      expect(
        keeps('filter://no-boilerplate', item),
        `boilerplate should drop ${JSON.stringify(item)}`,
      ).toBe(false)
    }
  })

  it('drops navigation bars', () => {
    for (const item of [
      'Previous | TOC | Next',
      'Previous Chapter',
      '← Previous',
      'Next Chapter →',
      'Next →',
      'Table of Contents',
      'TOC | Next',
    ]) {
      expect(
        keeps('filter://no-boilerplate', item),
        `boilerplate should drop ${JSON.stringify(item)}`,
      ).toBe(false)
    }
  })

  it('keeps prose that uses the same words normally', () => {
    for (const item of [
      'The chapter was long and boring.',
      'He read the chapter end to end.',
      'Back then it rained every day.',
      'Next morning she was gone.',
      'Previous owners had left the furniture.',
      'She turned the page.',
    ]) {
      expect(
        keeps('filter://no-boilerplate', item),
        `boilerplate should keep ${JSON.stringify(item)}`,
      ).toBe(true)
    }
  })

  it('drops non-string items instead of throwing', () => {
    for (const item of [7, null, undefined, true, {}, []]) {
      expect(
        keeps('filter://no-boilerplate', item),
        `boilerplate should drop ${String(item)}`,
      ).toBe(false)
    }
  })
})
