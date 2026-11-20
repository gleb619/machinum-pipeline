/**
 * Built-in URI scheme aliases — single source of truth.
 *
 * An alias is a shorthand scheme that resolves to the same Source/Target
 * factories as its canonical scheme and shares the same key space
 * (e.g. `mem://buffer` and `ephemeral://buffer` address one buffer).
 *
 * Waypoint modules register `schemeAliases('<canonical>')` instead of
 * repeating the alias in their `schemes` list.
 */
export const BUILTIN_SCHEME_ALIASES = {
  /** `mem://` is the short form of `ephemeral://`. */
  mem: 'ephemeral',
} as const

/** Alias schemes declared in {@link BUILTIN_SCHEME_ALIASES}. */
export type BuiltinSchemeAlias = keyof typeof BUILTIN_SCHEME_ALIASES

/**
 * All registered spellings of a built-in scheme: the canonical scheme first,
 * then every alias pointing at it.
 *
 * @example schemeAliases('ephemeral') // ['ephemeral', 'mem']
 */
export function schemeAliases(canonical: string): string[] {
  const aliases = Object.entries(BUILTIN_SCHEME_ALIASES)
    .filter(([, target]) => target === canonical)
    .map(([alias]) => alias)
  return [canonical, ...aliases]
}
