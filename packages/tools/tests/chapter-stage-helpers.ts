import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToolContext } from '@mt/core'

export const noop = () => {}

export const ctx = {
  run: { global: {}, logger: { info: noop, warn: noop, error: noop, debug: noop } },
} as unknown as ToolContext

export const ctxWith = (global: Record<string, unknown>) =>
  ({
    run: { global, logger: { info: noop, warn: noop, error: noop, debug: noop } },
  }) as unknown as ToolContext

export const CLEAN_ENV = {
  MT_TRANSLATE_BLOCK_LINES: '',
  MT_TRANSLATE_CONCURRENCY: '',
  MT_TRANSLATE_MAX_TOKENS: '',
  MT_TRANSLATE_TERMS: '',
  MT_PRIOR_TERMS: '',
}

export const reply = (content: string) => async () => ({
  content,
  model: 'm',
  tokens: 0,
  promptTokens: 0,
  completionTokens: 0,
})

export function chaptersDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mt-stage-'))
  mkdirSync(join(dir, 'schema'))
  writeFileSync(join(dir, 'schema', 'chapter1.summary.md'), '# T\n\n## Summary\n\nShort.\n')
  writeFileSync(join(dir, 'glossary.json'), JSON.stringify({ terms: [] }))
  return dir
}

export const xmlReply = (lines: readonly string[]): string =>
  lines
    .map((ru, i) => `<result><id>${i + 1}</id><translated>${ru}</translated></result>`)
    .join('\n')

export const originCount = (user: string): number => [...user.matchAll(/<origin>/g)].length
