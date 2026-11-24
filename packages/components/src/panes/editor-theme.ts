/**
 * Editor theme mapping (layout.md §10.4).
 *
 * The editor follows the document theme: `vs` on the light default, `vs-dark` only when
 * `html[data-theme='dark']`. No editor-specific setting exists in v1.
 */

export type EditorTheme = 'vs' | 'vs-dark'

export const THEME_ATTRIBUTE = 'data-theme'

/** `dark` (any casing) → `vs-dark`; everything else, including a missing value, stays light. */
export function editorTheme(theme: string | null | undefined): EditorTheme {
  return (theme ?? '').toLowerCase() === 'dark' ? 'vs-dark' : 'vs'
}

function readTheme(target: Element): string | null {
  return target.getAttribute(THEME_ATTRIBUTE)
}

/** Current document theme, read from `<html data-theme>`. */
export function documentTheme(
  target: Element | null | undefined = typeof document === 'undefined'
    ? undefined
    : document.documentElement,
): string | null {
  return target ? readTheme(target) : null
}

/**
 * Call `onChange` whenever `<html data-theme>` changes and return the unsubscribe function.
 * The caller applies the initial theme itself, so mounting does not emit twice.
 */
export function observeDocumentTheme(
  onChange: (theme: EditorTheme) => void,
  target: Element | null | undefined = typeof document === 'undefined'
    ? undefined
    : document.documentElement,
): () => void {
  if (!target) return () => {}
  const observer = new MutationObserver(() => {
    onChange(editorTheme(readTheme(target)))
  })
  observer.observe(target, { attributes: true, attributeFilter: [THEME_ATTRIBUTE] })
  return () => observer.disconnect()
}
