import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  BlockIdSetError,
  assertCompleteBlockIdSet,
  blockReplyEntries,
} from '../src/normalization/translation-reply.js'
import {
  type TranslateChapterStats,
  type TranslateLinesOptions,
  translateTaggedChapter,
} from '../src/normalization/translation-stage.js'

/**
 * Fixtures are the byte-exact `output.content` of the two ch11 block replies of the 2026-11 terms
 * A/B run (`machinum-sft-loop/s35/arm-{on,off}/run-sample/.mt/cache`):
 *
 * - `ch11-on-arm-ids-1-14.txt` (`ba82dd83…`) — 14 `<result>` entries, ids 1-14 contiguous, for a
 *   15-line block: the model merged two sources and renumbered, so id 7 already carries source
 *   line 8. Accepted as-is, the chapter kept its line count and shipped the shift.
 * - `ch11-off-arm-ids-1-15.txt` (`e1302ce6…`) — the same chapter with ids 1-15, the good render.
 */
const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/block-id-set')
const shortIdsReply = readFileSync(resolve(fixtures, 'ch11-on-arm-ids-1-14.txt'), 'utf-8')
const completeIdsReply = readFileSync(resolve(fixtures, 'ch11-off-arm-ids-1-15.txt'), 'utf-8')

/**
 * The ch13 block 4 reply of the 2026-12 T579 run (`/tmp/t579-replay/attempt4/debug`): five
 * `<result>` entries for four lines, the last id repeated, two entries mistyped `</related>`.
 * The block stage paired it with four real source lines; the ID mapping, not the text, is under
 * test, so short stand-in sources keep the parity and content-loss checks quiet.
 */
const repeatIdReply = readFileSync(resolve(fixtures, 'ch13-t579-repeat-id-reply.txt'), 'utf-8')
const REPEAT_ID_SOURCES = Array.from({ length: 4 }, (_, i) => `Source line ${i + 1}.`)

/** One `<result>` entry per given id. */
const replyWithIds = (ids: readonly number[]): string =>
  ids.map((id) => `<result><id>${id}</id><translated>Текст ${id}</translated></result>`).join('\n')

const SOURCES = Array.from({ length: 15 }, (_, i) => `Source line ${i + 1}.`)
const CHAPTER = ['# Chapter 11', '', ...SOURCES].join('\n')

const blockOptions = (
  over: Partial<TranslateLinesOptions> & Pick<TranslateLinesOptions, 'ask' | 'askRaw'>,
): TranslateLinesOptions => ({
  glossary: { terms: [] },
  summary: '',
  titleRu: 'Глава 11',
  concurrency: 1,
  blockLines: 15,
  ...over,
})

describe('block reply id set', () => {
  it('reads the real ch11 replies as the run did: 14 ids on, 15 ids off', () => {
    expect(blockReplyEntries(shortIdsReply).map((e) => e.key)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ])
    expect(blockReplyEntries(completeIdsReply).map((e) => e.key)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ])
  })

  it('rejects the ch11 ON-arm reply: 14 ids for a 15-line block, retryably', () => {
    expect(() => assertCompleteBlockIdSet(shortIdsReply, 15)).toThrow(BlockIdSetError)
    try {
      assertCompleteBlockIdSet(shortIdsReply, 15)
      expect.unreachable('the short id set must be rejected')
    } catch (err) {
      expect((err as BlockIdSetError).retryable).toBe(true)
      expect((err as Error).message).toContain('missing id(s) 15')
    }
  })

  it('accepts the ch11 OFF-arm reply for the same 15-line block', () => {
    expect(() => assertCompleteBlockIdSet(completeIdsReply, 15)).not.toThrow()
  })

  it('accepts a repeated id when the distinct ids still cover 1..count', () => {
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 2, 3]), 3)).not.toThrow()
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 3, 4, 4]), 4)).not.toThrow()
  })

  it('rejects a gap in the middle, a missing id, and ids that are not 1-based', () => {
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 4, 5]), 5)).toThrow(
      /missing id\(s\) 3/,
    )
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 3]), 4)).toThrow(/missing id\(s\) 4/)
    expect(() => assertCompleteBlockIdSet(replyWithIds([0, 1, 2]), 3)).toThrow(
      /id 0 outside 1\.\.3/,
    )
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 3, 4]), 3)).toThrow(
      /id 4 outside 1\.\.3/,
    )
    expect(() => assertCompleteBlockIdSet(replyWithIds([1, 2, 3, 5]), 4)).toThrow(
      /id 5 outside 1\.\.4/,
    )
    expect(() => assertCompleteBlockIdSet(replyWithIds([2, 3, 4]), 3)).toThrow(
      /id 4 outside 1\.\.3/,
    )
  })

  it('accepts a complete set in any order, and a reply that carries no ids at all', () => {
    expect(() => assertCompleteBlockIdSet(replyWithIds([3, 1, 2]), 3)).not.toThrow()
    expect(() => assertCompleteBlockIdSet('<translated>Первый</translated>', 1)).not.toThrow()
  })

  it('has a terms report to read even from the rejected reply', () => {
    expect(shortIdsReply).toContain('<terms>')
  })
})

/** The 2026-12-04 gemma-4-12B block shape: one `<result>` opener per line, closer only at the end. */
const unclosedResultReply = (values: readonly string[], closers: number): string =>
  values
    .map((value, i) => `<result><id>${i + 1}</id><translated>${value}</translated>`)
    .join('\n')
    .concat('\n</result>'.repeat(closers))

describe('block reply with a missing </result> (gemma-4-12B, 2026-12-04)', () => {
  const values = ['Первый.', 'Второй.', 'Третий.', 'Четвёртый.', 'Пятый.', 'Шестой.']

  it('recovers every id when only the last entry is closed: 6 openers, 1 closer', () => {
    const reply = unclosedResultReply(values, 1)
    expect(blockReplyEntries(reply).map((e) => e.key)).toEqual([1, 2, 3, 4, 5, 6])
    expect(blockReplyEntries(reply).map((e) => e.value)).toEqual(values)
    expect(() => assertCompleteBlockIdSet(reply, 6)).not.toThrow()
  })

  it('recovers an entry whose </translated> is missing too: 6 openers, 4 closers, 4 values closed', () => {
    const reply = [
      '<result><id>1</id><translated>Первый.</translated>',
      '<result><id>2</id><translated>Второй.</translated>',
      '<result><id>3</id><translated>Третий.</translated>',
      '<result><id>4</id><translated>Четвёртый.',
      '<result><id>5</id><translated>Пятый.',
      '<result><id>6</id><translated>Шестой.</translated></result>',
    ].join('\n')
    expect(blockReplyEntries(reply).map((e) => e.key)).toEqual([1, 2, 3, 4, 5, 6])
    expect(blockReplyEntries(reply).map((e) => e.value)).toEqual(values)
    expect(() => assertCompleteBlockIdSet(reply, 6)).not.toThrow()
  })

  it('still rejects a merged entry: two ids inside one <result> lose the second id', () => {
    const merged =
      '<result><id>1</id><translated>Первый.</translated>' +
      '<id>2</id><translated>Второй.</translated></result>' +
      '<result><id>3</id><translated>Третий.</translated></result>'
    expect(blockReplyEntries(merged).map((e) => e.key)).toEqual([1, 3])
    expect(() => assertCompleteBlockIdSet(merged, 3)).toThrow(/missing id\(s\) 2/)
  })
})

/** The 2026-12-07 ch6 block 2 reply: the last entry closes `</related>`, not `</result>`. */
const mistypedCloserReply = [
  '<context>',
  '<result><id>1</id><translated>«Это щедро», — сказала Надя, и она действительно так считала, и замолчала в ожидании.</translated></result>',
  '<result><id>2</id><translated>Была, как он сказал, одна небольшая хозяйственная деталь.</translated></result>',
  '<result><id>3</id><translated>«Эти записи общедоступны», — сказала Надя.</translated></result>',
  '<result><id>4</id><translated>Раск улыбнулся. Это была хорошая улыбка, хорошо выстроенная.</related>',
  '</context>',
].join('\n')

describe('block reply closed with a mistyped </related> (gemma-4-12B, 2026-12-07 ch6)', () => {
  it('keeps the last entry: its value ends at the wrong closer, not at the reply tail', () => {
    const entries = blockReplyEntries(mistypedCloserReply)
    expect(entries.map((e) => e.key)).toEqual([1, 2, 3, 4])
    expect(entries[3]?.value).toBe('Раск улыбнулся. Это была хорошая улыбка, хорошо выстроенная.')
    expect(entries[3]?.value).not.toContain('\n')
    expect(() => assertCompleteBlockIdSet(mistypedCloserReply, 4)).not.toThrow()
  })

  it('needs no retry and no per-line fallback', async () => {
    const body = Array.from({ length: 4 }, (_, i) => `Body line ${i + 1}.`)
    const decisions: string[] = []
    let stats: TranslateChapterStats | undefined
    let blocks = 0
    const ru = await translateTaggedChapter(['# Chapter 6', '', ...body].join('\n'), {
      glossary: { terms: [] },
      summary: '',
      titleRu: 'Глава 6',
      concurrency: 1,
      blockLines: 4,
      ask: async () => {
        throw new Error('the complete block must not fall back to per-line requests')
      },
      askRaw: async () => {
        blocks += 1
        return mistypedCloserReply
      },
      onBlockRetry: (reason) => {
        decisions.push(reason)
      },
      onStats: (s) => {
        stats = s
      },
    })
    expect(blocks).toBe(1)
    expect(decisions).toEqual([])
    expect(stats).toEqual({ lines: 4, calls: 1, cacheHits: 0, fallbackLines: 0 })
    expect(ru.split('\n')).toHaveLength(6)
  })
})

/**
 * Runs one body through the block stage with a fixed block reply. The per-line `ask` answers
 * `Перевод N.` for the source line it finds in the prompt.
 */
async function runBlockStage(body: readonly string[], blockReply: string) {
  const decisions: string[] = []
  const linePrompts: string[] = []
  let stats: TranslateChapterStats | undefined
  const ru = await translateTaggedChapter(['# Chapter 13', '', ...body].join('\n'), {
    glossary: { terms: [] },
    summary: '',
    titleRu: 'Глава 13',
    concurrency: 1,
    blockLines: body.length,
    ask: async (_system, user) => {
      linePrompts.push(user)
      const at = body.findIndex((line) => user.includes(line))
      return `Перевод ${at + 1}.`
    },
    askRaw: async () => blockReply,
    onBlockRetry: (reason) => {
      decisions.push(reason)
    },
    onStats: (s) => {
      stats = s
    },
  })
  return { ru, decisions, linePrompts, stats }
}

describe('block stage when the reply repeats an id', () => {
  it('keeps every line of a complete reply: ids 1,2,3,4 cost no fallback', async () => {
    const body = Array.from({ length: 4 }, (_, i) => `Body line ${i + 1}.`)
    const { decisions, linePrompts, stats, ru } = await runBlockStage(
      body,
      replyWithIds([1, 2, 3, 4]),
    )
    expect(decisions).toEqual([])
    expect(linePrompts).toEqual([])
    expect(stats).toEqual({ lines: 4, calls: 1, cacheHits: 0, fallbackLines: 0 })
    expect(ru.split('\n')).toEqual(['# Глава 13', '', 'Текст 1', 'Текст 2', 'Текст 3', 'Текст 4'])
  })

  it('keeps lines 1 and 3 and re-asks only line 2 for the ids 1,2,2,3', async () => {
    const body = Array.from({ length: 3 }, (_, i) => `Body line ${i + 1}.`)
    const { decisions, linePrompts, stats, ru } = await runBlockStage(
      body,
      replyWithIds([1, 2, 2, 3]),
    )
    expect(decisions).toEqual([])
    expect(linePrompts).toHaveLength(1)
    expect(linePrompts[0]).toContain('Body line 2.')
    expect(stats).toEqual({ lines: 3, calls: 2, cacheHits: 0, fallbackLines: 1 })
    expect(ru.split('\n')).toEqual(['# Глава 13', '', 'Текст 1', 'Перевод 2.', 'Текст 3'])
  })

  it('keeps three lines and re-asks only line 4 for the ids 1,2,3,4,4', async () => {
    const body = Array.from({ length: 4 }, (_, i) => `Body line ${i + 1}.`)
    const { decisions, linePrompts, stats, ru } = await runBlockStage(
      body,
      replyWithIds([1, 2, 3, 4, 4]),
    )
    expect(decisions).toEqual([])
    expect(linePrompts).toHaveLength(1)
    expect(linePrompts[0]).toContain('Body line 4.')
    expect(stats).toEqual({ lines: 4, calls: 2, cacheHits: 0, fallbackLines: 1 })
    expect(ru.split('\n')).toEqual([
      '# Глава 13',
      '',
      'Текст 1',
      'Текст 2',
      'Текст 3',
      'Перевод 4.',
    ])
  })

  it('re-asks one line, not four, for the captured ch13 reply', async () => {
    const entries = blockReplyEntries(repeatIdReply)
    expect(entries.map((e) => e.key)).toEqual([1, 2, 3, 4, 4])
    const { decisions, linePrompts, stats, ru } = await runBlockStage(
      REPEAT_ID_SOURCES,
      repeatIdReply,
    )
    expect(decisions).toEqual([])
    expect(linePrompts).toHaveLength(1)
    expect(stats).toEqual({ lines: 4, calls: 2, cacheHits: 0, fallbackLines: 1 })
    const lines = ru.split('\n')
    expect(lines[0]).toBe('# Глава 13')
    expect(lines[2]).toBe(entries[0]?.value.trim())
    expect(lines[3]).toBe(entries[1]?.value.trim())
    expect(lines[4]).toBe(entries[2]?.value.trim())
    expect(lines[5]).toBe('Перевод 4.')
  })
})

describe('block stage on a rejected reply', () => {
  it('does not re-request the block, and translates every line of the window per line', async () => {
    const linePrompts: string[] = []
    const decisions: string[] = []
    let blocks = 0
    let stats: TranslateChapterStats | undefined
    const ru = await translateTaggedChapter(
      CHAPTER,
      blockOptions({
        ask: async (_system, user) => {
          linePrompts.push(user)
          const at = SOURCES.findIndex((line) => user.includes(line))
          return `Перевод ${at + 1}.`
        },
        askRaw: async () => {
          blocks += 1
          return shortIdsReply
        },
        onBlockRetry: (reason) => {
          decisions.push(reason)
        },
        onStats: (s) => {
          stats = s
        },
      }),
    )
    expect(blocks).toBe(1)
    expect(decisions).toEqual(['skip:block-id-set'])
    expect(linePrompts).toHaveLength(15)
    expect(stats).toEqual({ lines: 15, calls: 16, cacheHits: 0, fallbackLines: 15 })
    expect(ru.split('\n')).toEqual([
      '# Глава 11',
      '',
      ...SOURCES.map((_, i) => `Перевод ${i + 1}.`),
    ])
    // the merged entry that caused the shift never reaches the chapter
    const merged = (blockReplyEntries(shortIdsReply)[6]?.value ?? '').trim()
    expect(merged.length).toBeGreaterThan(0)
    expect(ru).not.toContain(merged)
  })

  it('keeps every line of a complete-id reply and sends no per-line request', async () => {
    let lines = 0
    const decisions: string[] = []
    const ru = await translateTaggedChapter(
      CHAPTER,
      blockOptions({
        ask: async () => {
          lines += 1
          return 'Не должен вызываться'
        },
        askRaw: async () => completeIdsReply,
        onBlockRetry: (reason) => {
          decisions.push(reason)
        },
      }),
    )
    expect(lines).toBe(0)
    expect(decisions).toEqual([])
    expect(ru.split('\n')).toHaveLength(17)
    expect(ru).not.toContain('<result>')
  })

  it('ch7 shape: 16 lines at block 4 with one id-set rejection cost 8 calls, not 9', async () => {
    const body = Array.from({ length: 16 }, (_, i) => `Body line ${i + 1}.`)
    const decisions: string[] = []
    let stats: TranslateChapterStats | undefined
    let blocks = 0
    const ru = await translateTaggedChapter(['# Chapter 7', '', ...body].join('\n'), {
      glossary: { terms: [] },
      summary: '',
      titleRu: 'Глава 7',
      concurrency: 1,
      blockLines: 4,
      ask: async (_system, user) => {
        const at = body.findIndex((line) => user.includes(line))
        return `Перевод ${at + 1}.`
      },
      askRaw: async () => {
        blocks += 1
        // the second block of the chapter loses id 2; a whole-block retry would repeat the reply
        return blocks === 2 ? replyWithIds([1, 3, 4]) : replyWithIds([1, 2, 3, 4])
      },
      onBlockRetry: (reason) => {
        decisions.push(reason)
      },
      onStats: (s) => {
        stats = s
      },
    })
    expect(blocks).toBe(4)
    expect(decisions).toEqual(['skip:block-id-set'])
    expect(stats).toEqual({ lines: 16, calls: 8, cacheHits: 0, fallbackLines: 4 })
    expect(ru.split('\n')).toHaveLength(18)
    expect(ru).not.toContain('<result>')
  })
})
