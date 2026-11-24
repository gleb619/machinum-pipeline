/**
 * URI alias/scheme constants and name normalization shared by the registry.
 */

/**
 * Maximum number of alias-to-alias hops before expansion fails.
 */
export const MAX_URI_ALIAS_DEPTH = 10

export const ALIAS_PREFIX = '@'
export const EVENT_SHORTCUT_PREFIX = '#'
export const EVENT_DEFAULT_NAME = 'default'
export const SCHEME_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*$/

/**
 * Normalize a `@name` alias to its bare name, or `undefined` when invalid.
 */
export function normalizeUriAliasName(raw: string): string | undefined {
  const trimmed = raw.trim()
  const name = trimmed.startsWith(ALIAS_PREFIX) ? trimmed.slice(1) : trimmed
  if (!name || /\s/.test(name)) return undefined
  if (name.startsWith(EVENT_SHORTCUT_PREFIX)) return undefined
  if (name.includes('://') || name.includes('/')) return undefined
  return name
}

/**
 * Normalize a scheme name: trim, drop one trailing `://`, lowercase.
 */
export function normalizeSchemeName(raw: string): string {
  return raw
    .trim()
    .replace(/:\/\/$/, '')
    .toLowerCase()
}
