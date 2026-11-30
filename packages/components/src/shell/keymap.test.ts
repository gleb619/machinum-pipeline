import { describe, expect, it } from 'vitest'
import { HOTKEYS } from '../lib/contract'
import { type CommandId, commandForEvent, isEditableTarget } from './keymap'

function chord(code: string, init: Partial<KeyboardEventInit> = {}, target?: EventTarget) {
  const event = new KeyboardEvent('keydown', {
    code,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    ...init,
  })
  if (target) Object.defineProperty(event, 'target', { value: target })
  return event
}

const CASES: ReadonlyArray<readonly [CommandId, string, boolean]> = [
  ['run', 'KeyR', false],
  ['pause', 'KeyP', false],
  ['resume', 'KeyR', true],
  ['stop', 'KeyS', false],
  ['auto-layout', 'KeyL', false],
  ['save', 'KeyS', true],
  ['toggle-graph', 'KeyG', false],
  ['toggle-sidebar', 'KeyB', false],
  ['focus-pipeline-filter', 'KeyF', false],
  ['next-tab', 'BracketRight', false],
  ['prev-tab', 'BracketLeft', false],
  ['close-tab', 'KeyW', false],
  ['toggle-history', 'KeyH', false],
]

describe('commandForEvent', () => {
  it('maps every contract hotkey to its command', () => {
    expect(CASES).toHaveLength(Object.keys(HOTKEYS).length)
    for (const [command, code, shift] of CASES) {
      expect(commandForEvent(chord(code, { shiftKey: shift }))).toBe(command)
    }
  })

  it('requires Alt and rejects Ctrl/Meta', () => {
    expect(commandForEvent(chord('KeyR', { altKey: false }))).toBeNull()
    expect(commandForEvent(chord('KeyR', { ctrlKey: true }))).toBeNull()
    expect(commandForEvent(chord('KeyR', { metaKey: true }))).toBeNull()
  })

  it('requires the exact Shift state, so Alt+R and Alt+Shift+R stay distinct', () => {
    expect(commandForEvent(chord('KeyR'))).toBe('run')
    expect(commandForEvent(chord('KeyR', { shiftKey: true }))).toBe('resume')
    expect(commandForEvent(chord('KeyP', { shiftKey: true }))).toBeNull()
  })

  it('ignores key repeat and unknown chords', () => {
    expect(commandForEvent(chord('KeyR', { repeat: true }))).toBeNull()
    expect(commandForEvent(chord('KeyQ'))).toBeNull()
  })

  it('ignores INPUT, TEXTAREA, SELECT and contenteditable targets', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')

    for (const target of [input, textarea, select, editable]) {
      expect(isEditableTarget(target)).toBe(true)
      expect(commandForEvent(chord('KeyR', {}, target))).toBeNull()
    }
    expect(isEditableTarget(document.createElement('button'))).toBe(false)
    expect(commandForEvent(chord('KeyR', {}, document.createElement('button')))).toBe('run')
  })
})
