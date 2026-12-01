import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolContext } from '@mt/core'
import { itemOf, toExchange } from '@mt/core'
import { describe, expect, it, vi } from 'vitest'
import { createPasteChapterTitle } from '../src/modification/paste-chapter-title.js'

function testCtx() {
  return {
    run: {
      global: {},
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    },
  } as unknown as ToolContext
}

const RU_CHAPTER = `---
title: Old Title
number: 3
---

# Old Title

First paragraph.

Second paragraph.
`

function chaptersDir(withRu: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-paste-title-'))
  if (withRu) {
    mkdirSync(join(dir, 'ru'), { recursive: true })
    writeFileSync(join(dir, 'ru', 'chapter3.md'), RU_CHAPTER)
  }
  return dir
}

const env = (chapterNum: number, titleRu: string) => ({
  id: 'ex-test',
  variables: [],
  item: { chapterNum, titleRu },
  meta: {},
})

describe('createPasteChapterTitle', () => {
  it('rewrites the frontmatter title and the H1, keeps the body', async () => {
    const dir = chaptersDir(true)
    const ctx = testCtx()
    const tool = createPasteChapterTitle({ chaptersDir: dir })
    const out = await tool.invoke(toExchange(env(3, 'Новое название')), ctx)
    expect(itemOf(out)).toEqual({ chapterNum: 3, titleRu: 'Новое название' })
    const written = readFileSync(join(dir, 'ru', 'chapter3.md'), 'utf-8')
    expect(written).toContain('title: Новое название')
    expect(written).toMatch(/^# Новое название$/m)
    expect(written).not.toContain('# Old Title')
    expect(written).toContain('First paragraph.')
    expect(written).toContain('Second paragraph.')
    expect(written).toContain('number: 3')
    expect(ctx.run.logger.info).toHaveBeenCalledWith('[translate] chapter=3 title pasted')
  })

  it('pastes without adding frontmatter when the file has none (line parity safe)', async () => {
    const dir = chaptersDir(false)
    const plain = '# Old Title\n\nFirst paragraph.\n\nSecond paragraph.\n'
    mkdirSync(join(dir, 'ru'), { recursive: true })
    writeFileSync(join(dir, 'ru', 'chapter4.md'), plain)
    const ctx = testCtx()
    const tool = createPasteChapterTitle({ chaptersDir: dir, log: false })
    await tool.invoke(toExchange(env(4, 'Новое название')), ctx)
    expect(readFileSync(join(dir, 'ru', 'chapter4.md'), 'utf-8')).toBe(
      '# Новое название\n\nFirst paragraph.\n\nSecond paragraph.\n',
    )
  })

  it('is a no-op when the ru chapter file does not exist yet', async () => {
    const dir = chaptersDir(false)
    const ctx = testCtx()
    const tool = createPasteChapterTitle({ chaptersDir: dir })
    const input = { chapterNum: 4, titleRu: 'Заголовок' }
    const out = await tool.invoke(toExchange(env(4, 'Заголовок')), ctx)
    expect(itemOf(out)).toEqual(input)
  })

  it('pastes every item of a batch', async () => {
    const dir = chaptersDir(true)
    const ctx = testCtx()
    writeFileSync(join(dir, 'ru', 'chapter5.md'), RU_CHAPTER.replaceAll('number: 3', 'number: 5'))
    const tool = createPasteChapterTitle({ chaptersDir: dir, log: false })
    const out = await tool.invoke(
      toExchange({
        id: 'ex-test',
        item: { chapterNum: 3, titleRu: 'Три' },
        items: [
          { chapterNum: 3, titleRu: 'Три' },
          { chapterNum: 5, titleRu: 'Пять' },
        ],
        meta: {},
      }),
      ctx,
    )
    expect(out.items).toHaveLength(2)
    expect(readFileSync(join(dir, 'ru', 'chapter3.md'), 'utf-8')).toContain('title: Три')
    expect(readFileSync(join(dir, 'ru', 'chapter5.md'), 'utf-8')).toContain('title: Пять')
  })
})
