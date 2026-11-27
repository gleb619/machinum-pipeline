import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TRANSLATE_BUDGET_MAX_CHARS,
  resolveSlotsTokenBudget,
  resolveTranslateBudget,
} from '../src/normalization/translation-stage/config.js'
import { ctxWith } from './chapter-stage-helpers.js'

const CLEAN = {
  MT_TRANSLATE_BUDGET_MAX_CHARS: '',
  MT_TRANSLATE_BUDGET_THINK_RESERVE: '',
  MT_TRANSLATE_BUDGET_SLOTS_RESERVE: '',
  MT_TRANSLATE_BUDGET_OUTPUT_RESERVE: '',
}

const budgetCtx = (settings: Record<string, unknown> = {}, env: Record<string, string> = {}) =>
  ctxWith({ settings, env: { ...CLEAN, ...env } })

describe('resolveTranslateBudget', () => {
  it('applies the documented defaults', () => {
    const budget = resolveTranslateBudget(budgetCtx())
    expect(budget.maxChars).toBe(DEFAULT_TRANSLATE_BUDGET_MAX_CHARS)
    expect(budget.maxChars).toBe(12000)
    expect(budget.thinkReserve).toBe(0) // no model resolves from the stub ctx
    expect(budget.slotsReserve).toBe(3000) // 25% of maxChars
    expect(budget.outputReserve).toBe(6000) // maxChars / 2
    expect(budget.chunkChars).toBe(12000 - 3000 - 6000)
    expect(budget.partChars).toBe(budget.chunkChars)
    expect(budget.slotsCeiling).toBe(Math.min(3000, Math.floor(budget.chunkChars / 4)))
  })

  it('settings win over env, env wins over defaults', () => {
    const env = {
      MT_TRANSLATE_BUDGET_MAX_CHARS: '20000',
      MT_TRANSLATE_BUDGET_SLOTS_RESERVE: '4000',
    }
    const fromEnv = resolveTranslateBudget(budgetCtx({}, env))
    expect(fromEnv.maxChars).toBe(20000)
    expect(fromEnv.slotsReserve).toBe(4000)
    const fromSettings = resolveTranslateBudget(
      budgetCtx(
        { 'translate.budget.maxChars': 16000, 'translate.budget.outputReserve': 2000 },
        env,
      ),
    )
    expect(fromSettings.maxChars).toBe(16000)
    expect(fromSettings.outputReserve).toBe(2000)
    expect(fromSettings.slotsReserve).toBe(4000) // env still applies where settings are silent
  })

  it('tool options win over every layer', () => {
    const budget = resolveTranslateBudget(
      budgetCtx({ 'translate.budget.maxChars': 16000 }, { MT_TRANSLATE_BUDGET_MAX_CHARS: '20000' }),
      { maxChars: 9000, thinkReserve: 500 },
    )
    expect(budget.maxChars).toBe(9000)
    expect(budget.thinkReserve).toBe(500)
  })

  it('accepts numeric strings in settings', () => {
    const budget = resolveTranslateBudget(budgetCtx({ 'translate.budget.maxChars': '15000' }))
    expect(budget.maxChars).toBe(15000)
  })

  it('throws on an invalid settings value, naming the key', () => {
    expect(() => resolveTranslateBudget(budgetCtx({ 'translate.budget.maxChars': 'x' }))).toThrow(
      /Invalid settings\.translate\.budget\.maxChars: expected a positive integer/,
    )
    expect(() => resolveTranslateBudget(budgetCtx({ 'translate.budget.slotsReserve': 0 }))).toThrow(
      /Invalid settings\.translate\.budget\.slotsReserve/,
    )
    expect(() =>
      resolveTranslateBudget(budgetCtx({ 'translate.budget.outputReserve': -5 })),
    ).toThrow(/Invalid settings\.translate\.budget\.outputReserve/)
  })

  it('ignores invalid env values silently', () => {
    const budget = resolveTranslateBudget(budgetCtx({}, { MT_TRANSLATE_BUDGET_MAX_CHARS: 'nope' }))
    expect(budget.maxChars).toBe(12000)
  })

  it('subtracts overheadChars from chunkChars and floors slotsCeiling at chunkChars/4', () => {
    const budget = resolveTranslateBudget(budgetCtx(), { overheadChars: 1000 })
    expect(budget.chunkChars).toBe(12000 - 3000 - 6000 - 1000)
    expect(budget.slotsCeiling).toBe(Math.floor(budget.chunkChars / 4))
  })

  it('resolveSlotsTokenBudget converts the slots ceiling at 3.5 chars/token', () => {
    // slotsCeiling = min(slotsReserve 3000, chunkChars/4 = 750) = 750
    expect(resolveSlotsTokenBudget(budgetCtx())).toBe(Math.floor(750 / 3.5))
  })
})
