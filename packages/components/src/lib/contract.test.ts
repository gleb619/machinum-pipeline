import { describe, expect, it } from 'vitest'
import {
  BUTTONS,
  TEXT,
  clock,
  money,
  stateColor,
  stateGlyph,
  stateLabel,
  workerStatusColor,
} from './contract'

describe('stateColor', () => {
  it.each([
    ['running', 'text-green-400'],
    ['paused', 'text-yellow-400'],
    ['done', 'text-blue-400'],
    ['failed', 'text-red-400'],
    ['pending', 'text-gray-600'],
    ['unknown', 'text-gray-600'],
    ['', 'text-gray-600'],
  ])('maps %s to %s', (state, expected) => {
    expect(stateColor(state)).toBe(expected)
  })
})

describe('stateGlyph', () => {
  it.each([
    ['running', '●'],
    ['paused', '⏸'],
    ['done', '✓'],
    ['failed', '✕'],
    ['pending', '○'],
    ['other', '○'],
  ])('maps %s to %s', (state, expected) => {
    expect(stateGlyph(state)).toBe(expected)
  })
})

describe('stateLabel', () => {
  it.each([
    ['running', 'RUNNING'],
    ['paused', 'PAUSED'],
    ['done', 'DONE'],
    ['failed', 'FAILED'],
    ['pending', 'PENDING'],
  ])('uppercases %s', (state, expected) => {
    expect(stateLabel(state)).toBe(expected)
  })
})

describe('workerStatusColor', () => {
  it.each([
    ['online', 'text-green-400'],
    ['lost', 'text-red-400'],
    ['pending', 'text-gray-600'],
    ['', 'text-gray-600'],
  ])('maps %s to %s', (status, expected) => {
    expect(workerStatusColor(status)).toBe(expected)
  })
})

describe('BUTTONS', () => {
  it('keeps the literal labels from layout.md §4/§10.3', () => {
    expect(BUTTONS).toEqual({
      run: '▶ Run',
      pause: '⏸ Pause',
      resume: '▶ Resume',
      stop: '■ Stop',
      autoLayout: 'Auto-layout',
      save: 'Save',
    })
  })
})

describe('TEXT', () => {
  it('keeps the literal strings from layout.md §6/§10.7', () => {
    expect(TEXT).toEqual({
      loadingPipelines: 'Loading pipelines...',
      noPipelines: 'No pipelines registered.',
      noRuns: 'No runs yet. Start one from the Pipelines tab.',
      loadingRouter: 'Loading router status...',
      routerTokenRequired: 'Router token required or invalid',
      noRouterCalls: 'No router calls logged today.',
      loadingWorkers: 'Loading workers...',
      noWorkers: 'No workers registered.',
      noRunSelected: 'No run selected.',
    })
  })
})

describe('formatting helpers', () => {
  it('formats money with four decimals', () => {
    expect(money(1.5)).toBe('$1.5000')
    expect(money(0)).toBe('$0.0000')
  })

  it('shows an unparsable timestamp verbatim', () => {
    expect(clock('not-a-date')).toBe('not-a-date')
  })

  it('formats a valid timestamp with the locale clock', () => {
    expect(clock('2026-01-02T03:04:05Z')).toBe(
      new Date('2026-01-02T03:04:05Z').toLocaleTimeString(),
    )
  })
})
