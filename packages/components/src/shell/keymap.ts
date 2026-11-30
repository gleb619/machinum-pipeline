/**
 * Global shell shortcuts (layout.md §10.3).
 *
 * Shortcuts match `KeyboardEvent.code`, so the physical key is the same on every keyboard layout.
 * The labels the UI shows live in `HOTKEYS` (`lib/contract.ts`); this module only maps an event to
 * an intent and never duplicates the display strings.
 *
 * `commandForEvent` is pure: it installs nothing and only reads the event. The caller owns
 * `preventDefault`, so an unmatched chord keeps its browser/editor meaning.
 */

export type CommandId =
  | 'run'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'auto-layout'
  | 'save'
  | 'toggle-graph'
  | 'toggle-sidebar'
  | 'focus-pipeline-filter'
  | 'next-tab'
  | 'prev-tab'
  | 'close-tab'
  | 'toggle-history'

interface Binding {
  readonly code: string
  readonly command: CommandId
  /** Exact Shift state; omitted means Shift must not be held. */
  readonly shift?: boolean
}

/**
 * `Alt` is required and `Ctrl`/`Meta` are rejected for every binding, so the table only carries
 * the physical code and the Shift variant.
 */
const BINDINGS: readonly Binding[] = [
  { code: 'KeyR', command: 'run' },
  { code: 'KeyP', command: 'pause' },
  { code: 'KeyR', command: 'resume', shift: true },
  { code: 'KeyS', command: 'stop' },
  { code: 'KeyL', command: 'auto-layout' },
  { code: 'KeyS', command: 'save', shift: true },
  { code: 'KeyG', command: 'toggle-graph' },
  { code: 'KeyB', command: 'toggle-sidebar' },
  { code: 'KeyF', command: 'focus-pipeline-filter' },
  { code: 'BracketRight', command: 'next-tab' },
  { code: 'BracketLeft', command: 'prev-tab' },
  { code: 'KeyW', command: 'close-tab' },
  { code: 'KeyH', command: 'toggle-history' },
]

/** A text field owns its keystrokes; global shortcuts must not steal `Alt+F` etc. from it. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  // jsdom has no `isContentEditable`; the attribute is the portable check.
  if (target.isContentEditable) return true
  const editable = target.getAttribute('contenteditable')
  if (editable !== null && editable !== 'false') return true
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}

/** The command for a keydown event, or `null` when the chord is not a shell shortcut. */
export function commandForEvent(event: KeyboardEvent): CommandId | null {
  if (event.repeat) return null
  if (!event.altKey || event.ctrlKey || event.metaKey) return null
  if (isEditableTarget(event.target)) return null

  const binding = BINDINGS.find(
    (candidate) => candidate.code === event.code && (candidate.shift === true) === event.shiftKey,
  )
  return binding?.command ?? null
}
