import { DEFAULT_MIN_CHAPTER_CHARS } from '@mt/core'
import type { FilterContext } from '@mt/core'
import { defineBuiltinFilter, numberParam, stringItem } from './builtin.js'

const LENGTH_PARAMS = [{ name: 'n', in: 'path', type: 'number', required: true, min: 0 }] as const
const MIN_CHAPTER_CHARS_ENV = 'MT_MIN_CHAPTER_CHARS'
const MIN_CHAPTER_CHARS_SETTING = 'filter.minChapterChars'

/**
 * `filter://min-length/<n>` — keeps strings at least `n` characters long.
 *
 * Length is JavaScript `String.length`: UTF-16 code units, so astral characters (emoji)
 * count as two. Non-string items drop.
 */
export const minLength = defineBuiltinFilter({
  id: 'FT015',
  name: 'min-length',
  description:
    'Keeps strings at least <n> characters long (UTF-16 code units); drops non-string items',
  appliesTo: 'string',
  params: LENGTH_PARAMS,
  when: (ex, params) => {
    const value = stringItem(ex)
    return value !== undefined && value.length >= numberParam(params, 'n')
  },
})

/**
 * `filter://max-length/<n>` — keeps strings at most `n` characters long.
 *
 * Length is JavaScript `String.length`: UTF-16 code units, so astral characters (emoji)
 * count as two. Non-string items drop.
 */
export const maxLength = defineBuiltinFilter({
  id: 'FT016',
  name: 'max-length',
  description:
    'Keeps strings at most <n> characters long (UTF-16 code units); drops non-string items',
  appliesTo: 'string',
  params: LENGTH_PARAMS,
  when: (ex, params) => {
    const value = stringItem(ex)
    return value !== undefined && value.length <= numberParam(params, 'n')
  },
})

function isBlank(raw: unknown): boolean {
  return raw === undefined || raw === null || String(raw).trim() === ''
}

function parsePositiveInteger(raw: unknown, source: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${source} must be a positive integer, got ${JSON.stringify(String(raw))}`)
  }
  return value
}

function resolveChapterMinLength(ctx: FilterContext): number {
  const fromEnv = ctx.run.global.env[MIN_CHAPTER_CHARS_ENV]
  if (!isBlank(fromEnv)) return parsePositiveInteger(fromEnv, `env ${MIN_CHAPTER_CHARS_ENV}`)
  const fromSettings = ctx.run.global.settings[MIN_CHAPTER_CHARS_SETTING]
  if (!isBlank(fromSettings)) {
    return parsePositiveInteger(fromSettings, `mt.json setting ${MIN_CHAPTER_CHARS_SETTING}`)
  }
  return DEFAULT_MIN_CHAPTER_CHARS
}

/**
 * `filter://chapter-min-length` — keeps chapter strings at least the resolved threshold.
 *
 * The threshold resolves in `prepare`, before the first decision: env
 * `MT_MIN_CHAPTER_CHARS` → mt.json `filter.minChapterChars` →
 * `DEFAULT_MIN_CHAPTER_CHARS`. A blank env or setting falls through. Non-string items drop.
 */
export const chapterMinLength = defineBuiltinFilter({
  id: 'FT019',
  name: 'chapter-min-length',
  description: 'Keeps chapter strings at least the resolved minimum length; drops non-string items',
  appliesTo: 'string',
  prepare: (_input, _params, ctx) => {
    const threshold = resolveChapterMinLength(ctx)
    return (ex) => {
      const value = stringItem(ex)
      return value !== undefined && value.length >= threshold
    }
  },
})
