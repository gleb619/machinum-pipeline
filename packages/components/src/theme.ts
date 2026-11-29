/**
 * Document theme (colors.md §1): `html[data-theme='dark']` flips the token values; light is the
 * no-attribute default. No `prefers-color-scheme` in v1 — there is no `auto` value yet.
 */

export type Theme = 'light' | 'dark'

export const THEME_ATTRIBUTE = 'data-theme'
export const THEME_STORAGE_KEY = 'mt-theme'
export const DEFAULT_THEME: Theme = 'light'

export const THEMES: readonly Theme[] = ['light', 'dark']

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value)
}

/**
 * Stored theme, then the attribute already applied at first paint, then the light default.
 * Storage can be unavailable (private mode, disabled cookies); that is not an error.
 */
export function readTheme(): Theme {
  try {
    const stored = globalThis.localStorage?.getItem(THEME_STORAGE_KEY)
    if (isTheme(stored)) return stored
  } catch {
    // fall through to the document attribute
  }
  if (typeof document !== 'undefined') {
    const applied = document.documentElement.getAttribute(THEME_ATTRIBUTE)
    if (isTheme(applied)) return applied
  }
  return DEFAULT_THEME
}

/**
 * Flip the whole page by setting the root attribute and persisting the choice. A storage failure
 * must not prevent the visual switch, so the write is best-effort.
 */
export function applyTheme(theme: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
  }
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // the attribute is set; the choice just will not survive a reload
  }
}
