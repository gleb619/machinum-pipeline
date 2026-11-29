import { createExchange, getVariable, itemOf } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { describe, expect, it } from 'vitest'

import {
  LineParityError,
  type LineParityInput,
  type LineParityReport,
  applyLineParityEscapeHatch,
  createLineParityLinter,
  lintLineParity,
  parityFeedback,
} from '../src/verification/line-parity-linter.js'

const EN = ['# Chapter 1: Start', '', 'He walked in.', '', '[System: level up!]', ''].join('\n')
const RU = ['# Глава 1: Начало', '', 'Он вошёл.', '', '[Система: уровень повышен!]', ''].join('\n')

const codes = (en: string, ru: string) => lintLineParity(en, ru).issues.map((i) => i.code)

describe('lintLineParity', () => {
  it('accepts a matching translation', () => {
    const r = lintLineParity(EN, RU)
    expect(r.ok).toBe(true)
    expect(r.errors).toBe(0)
    expect(r.enLines).toBe(r.ruLines)
  })

  it('flags a token in a foreign script inside an otherwise Russian line', () => {
    const ru = [
      '# Глава 1: Начало',
      '',
      'Они намотали его на палубный甲板 магазина, и он молчал.',
      '',
      '[Система: уровень повышен!]',
      '',
    ].join('\n')
    const report = lintLineParity(EN, ru)
    expect(report.ok).toBe(false)
    expect(report.issues.map((i) => i.code)).toContain('foreign-script')
  })

  it('does not flag Latin brand names', () => {
    const ru = [
      '# Глава 1: Начало',
      '',
      'Он слушал Revox A77 и молчал.',
      '',
      '[Система: уровень повышен!]',
      '',
    ].join('\n')
    expect(codes(EN, ru)).not.toContain('foreign-script')
  })

  it('does not flag a foreign script carried over from the source line', () => {
    const en = 'The sign «東京» hung over the door.'
    const ru = 'Над дверью висела табличка «Токио (東京)».'
    expect(codes(en, ru)).not.toContain('foreign-script')
  })

  it('still flags a foreign token absent from an ASCII source line', () => {
    const en = 'The sign hung over the door.'
    const ru = 'Над дверью висела табличка 東京.'
    expect(codes(en, ru)).toContain('foreign-script')
  })

  it('flags a line count mismatch', () => {
    expect(codes(EN, RU.replace('\n\nОн вошёл.', ''))).toContain('line-count')
  })

  it('flags shifted empty lines', () => {
    const ru = ['# Глава 1: Начало', 'Он вошёл.', '', '', '[Система: уровень повышен!]', ''].join(
      '\n',
    )
    expect(codes(EN, ru)).toContain('empty-line-position')
  })

  it('flags a lost bracket line', () => {
    const ru = RU.replace('[Система: уровень повышен!]', 'Система: уровень повышен!')
    expect(codes(EN, ru)).toContain('bracket-line-position')
  })

  it('flags leftover term tags and think blocks', () => {
    const ru = RU.replace('Он вошёл.', '<think>x<term id="a">Он</term> вошёл.')
    const c = codes(EN, ru)
    expect(c).toContain('term-tag-left')
    expect(c).toContain('think-block')
  })

  it('flags an untranslated text via the Cyrillic ratio', () => {
    const r = lintLineParity(EN, EN)
    expect(r.ok).toBe(false)
    expect(r.issues.map((i) => i.code)).toContain('low-cyrillic')
  })

  it('can downgrade the Cyrillic check to a warning', () => {
    const r = lintLineParity(EN, EN, { cyrillicSeverity: 'warn' })
    expect(r.ok).toBe(true)
    expect(r.warnings).toBeGreaterThan(0)
  })

  it('warns about a long line without Cyrillic', () => {
    const long = 'He walked slowly into the great hall of the old keep.'
    const r = lintLineParity(`${long}\nок`, `${long}\nок`, { cyrillicSeverity: 'warn' })
    expect(r.issues.some((i) => i.code === 'untranslated-line' && i.severity === 'warn')).toBe(true)
  })

  it('fails an English echo on a line when untranslatedSeverity is error', () => {
    const long = 'He walked slowly into the great hall of the old keep.'
    const r = lintLineParity(`${long}\nок`, `${long}\nок`, {
      cyrillicSeverity: 'warn',
      untranslatedSeverity: 'error',
    })
    expect(r.ok).toBe(false)
    expect(r.issues).toContainEqual(
      expect.objectContaining({ code: 'untranslated-line', severity: 'error', line: 1 }),
    )
  })

  it('accepts a legitimately short Cyrillic line with untranslatedSeverity error', () => {
    const en = 'He walked slowly into the great hall of the old keep.'
    const r = lintLineParity(en, 'Да.', { untranslatedSeverity: 'error' })
    expect(r.ok).toBe(true)
    expect(r.issues.some((i) => i.code === 'untranslated-line')).toBe(false)
  })
})

describe('parityFeedback (measured feedback for retry prompts, T138)', () => {
  it('reports line counts, Cyrillic ratio and the hard errors', () => {
    const report = lintLineParity(EN, EN) // untranslated: low-cyrillic error
    const fb = parityFeedback(report)
    expect(fb).toContain(`EN ${report.enLines} lines, RU ${report.ruLines} lines`)
    expect(fb).toContain(`Cyrillic ratio ${report.cyrillicRatio}`)
    expect(fb).toContain('below 0.3')
  })

  it('includes the line-count delta when counts differ', () => {
    const report = lintLineParity(EN, RU.replace('\n\nОн вошёл.', ''))
    expect(parityFeedback(report)).toContain(`line-count delta ${report.ruLines - report.enLines}`)
  })

  it('LineParityError carries the measured feedback', async () => {
    const run = createLineParityLinter().invoke(
      createExchange({ en: EN, ru: EN }, { id: 'ex-test', meta: {}, variables: [] }),
      {} as ToolContext,
    )
    await expect(run).rejects.toMatchObject({
      retryable: true,
      feedback: expect.stringContaining('Cyrillic ratio'),
    })
  })
})

describe('lineParityLinter tool', () => {
  const ctx = {} as ToolContext

  it('writes the parity variable for a good pair', async () => {
    const out = await createLineParityLinter().invoke(
      createExchange({ en: EN, ru: RU }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(getVariable<{ ok: boolean }>(out, 'parity')?.ok).toBe(true)
  })

  it('throws a retryable LineParityError on hard errors', async () => {
    const run = createLineParityLinter().invoke(
      createExchange({ en: EN, ru: 'Он' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    await expect(run).rejects.toBeInstanceOf(LineParityError)
    await expect(run).rejects.toMatchObject({ retryable: true })
  })

  it('reports without throwing when throwOnError is false', async () => {
    const out = await createLineParityLinter({ throwOnError: false }).invoke(
      createExchange({ en: EN, ru: 'Он' }, { id: 'ex-test', meta: {}, variables: [] }),
      ctx,
    )
    expect(getVariable<{ ok: boolean }>(out, 'parity')?.ok).toBe(false)
  })
})

describe('line parity escape hatch (T142)', () => {
  const ctx = {} as ToolContext

  const makeEnv = (en: string, ru: string): Exchange<LineParityInput> =>
    createExchange({ en, ru }, { id: 'ex-test', meta: {}, variables: [] })

  it('accepts a stable low-cyrillic failure on the second attempt', async () => {
    const en = '# Chapter 1\nAlpha Beta Gamma Delta Epsilon Zeta Eta Theta.'
    const ru = '# Глава 1\nAlpha Beta Gamma Delta Epsilon Zeta Eta Theta.'
    const env = makeEnv(en, ru)
    const linter = createLineParityLinter({ escapeHatch: true })

    const first = linter.invoke(env, ctx)
    await expect(first).rejects.toBeInstanceOf(LineParityError)

    const second = await linter.invoke(env, ctx)
    const report = getVariable<LineParityReport>(second, 'parity')
    expect(report?.ok).toBe(true)
    expect(report?.escapeHatch).toBe(true)
    expect(report?.issues.some((i) => i.code === 'low-cyrillic-accepted')).toBe(true)
  })

  it('rejects when the cyrillic ratio changes beyond tolerance', async () => {
    const en =
      '# Chapter 1\nAlpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho Sigma Tau Upsilon Phi Chi Psi Omega.'
    const env = makeEnv(
      en,
      '# Глава 1\nAlpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho Sigma Tau Upsilon Phi Chi Psi Omega.',
    )
    const linter = createLineParityLinter({ escapeHatch: true })
    await expect(linter.invoke(env, ctx)).rejects.toBeInstanceOf(LineParityError)
    itemOf(env).ru = '# Глава 1\nAlpha Beta Gamma Delta.'
    await expect(linter.invoke(env, ctx)).rejects.toBeInstanceOf(LineParityError)
  })

  it('does not accept when other hard errors are present', async () => {
    const en = '# Chapter 1\nLine one.'
    const ru = '# Глава 1\nLine one.\nExtra line.'
    const env = makeEnv(en, ru)
    const linter = createLineParityLinter({ escapeHatch: true })
    await expect(linter.invoke(env, ctx)).rejects.toBeInstanceOf(LineParityError)
    await expect(linter.invoke(env, ctx)).rejects.toBeInstanceOf(LineParityError)
  })

  it('accepts a stable low-cyrillic failure with custom tolerances', () => {
    const current: LineParityReport = {
      ...lintLineParity('# x', '# x'),
      issues: [{ code: 'low-cyrillic', severity: 'error', message: 'ratio low' }],
      errors: 1,
      ok: false,
    }
    const previous: LineParityReport = {
      ...lintLineParity('# x', '# x'),
      cyrillicRatio: current.cyrillicRatio + 0.001,
      issues: [{ code: 'low-cyrillic', severity: 'error', message: 'ratio low' }],
      errors: 1,
      ok: false,
    }
    const accepted = applyLineParityEscapeHatch(current, previous, { absoluteTolerance: 0.002 })
    expect(accepted.ok).toBe(true)
    expect(accepted.escapeHatch).toBe(true)
  })
})
