import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createExchange, getVariable, itemOf, variable } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRuTitleFromChapterDoc } from '../src/modification/ru-title-from-chapter-doc.js'
import { titlesToPasteInputs } from '../src/modification/translate-title-inputs.js'

const tempDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-title-tools-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function ctxWith(root: string, uris: Record<string, string> = {}): ToolContext {
  return {
    run: {
      global: { env: {}, project: { name: 'test', root }, settings: { uris } },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    },
  } as unknown as ToolContext
}

describe('titlesToPasteInputs', () => {
  it('maps the translated title batch onto chapter numbers', async () => {
    const env = createExchange(
      { text: '# Глава 3: Соль' },
      {
        variables: [variable('chapters', ['# Chapter 3: Salt', '# Chapter 4: Ash'])],
        items: [{ text: '# Глава 3: Соль' }, { text: '# Глава 4: Пепел' }],
      },
    )
    const out = await titlesToPasteInputs.invoke(env, {} as ToolContext)
    expect(getVariable(out, 'chapters')).toEqual(['# Chapter 3: Salt', '# Chapter 4: Ash'])
    expect(out.items).toEqual([
      { chapterNum: 3, titleRu: 'Глава 3: Соль' },
      { chapterNum: 4, titleRu: 'Глава 4: Пепел' },
    ])
    expect(itemOf(out)).toEqual({ chapterNum: 3, titleRu: 'Глава 3: Соль' })
  })
})

describe('createRuTitleFromChapterDoc', () => {
  const RU_DOC = '---\ntitle: Новый заголовок\nnumber: 3\n---\n\n# Новый заголовок\n\nТело.\n'

  function chaptersRoot(withRu: boolean): string {
    const root = tempDir()
    if (withRu) {
      mkdirSync(join(root, 'chapters', 'ru'), { recursive: true })
      writeFileSync(join(root, 'chapters', 'ru', 'chapter3.md'), RU_DOC)
    }
    return root
  }

  const env = (chapterNum: number) => createExchange('body', { meta: { chapterNum, lang: 'en' } })

  it('reads the RU title from the frontmatter through a chaptersUri alias', async () => {
    const root = chaptersRoot(true)
    const tool = createRuTitleFromChapterDoc({ chaptersUri: '@chapters' })
    const out = await tool.invoke(env(3), ctxWith(root, { chapters: 'md://./chapters' }))
    expect(out.meta.titleRu).toBe('Новый заголовок')
  })

  it('falls back to the H1 when the frontmatter has no title', async () => {
    const root = chaptersRoot(false)
    mkdirSync(join(root, 'chapters', 'ru'), { recursive: true })
    writeFileSync(
      join(root, 'chapters', 'ru', 'chapter4.md'),
      '---\nnumber: 4\n---\n\n# Заголовок из H1\n\nТело.\n',
    )
    const tool = createRuTitleFromChapterDoc({ chaptersUri: '@chapters' })
    const out = await tool.invoke(env(4), ctxWith(root, { chapters: 'md://./chapters' }))
    expect(out.meta.titleRu).toBe('Заголовок из H1')
  })

  it('passes through when the ru chapter does not exist yet', async () => {
    const root = chaptersRoot(false)
    const tool = createRuTitleFromChapterDoc({ chaptersUri: '@chapters' })
    const input = env(3)
    const out = await tool.invoke(input, ctxWith(root, { chapters: 'md://./chapters' }))
    expect(out).toEqual(input)
  })

  it('lets chaptersDir win over chaptersUri', async () => {
    const root = chaptersRoot(true)
    const tool = createRuTitleFromChapterDoc({
      chaptersDir: join(root, 'chapters'),
      chaptersUri: '@missing',
    })
    const out = await tool.invoke(env(3), ctxWith(root))
    expect(out.meta.titleRu).toBe('Новый заголовок')
  })
})
