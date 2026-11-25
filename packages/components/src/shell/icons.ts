/**
 * Inline 16x16 icon set for the studio shell.
 *
 * Every entry is a list of `<path d>` values drawn on a `0 0 16 16` viewBox with
 * `fill="none"`, `stroke="currentColor"`, round caps and joins. Keeping the path data here
 * (instead of an icon package) keeps the shell dependency-free and lets tests assert that a
 * button/icon slot renders an `<svg>`.
 */

export type IconName = 'play' | 'pause' | 'stop' | 'layout' | 'save' | 'list' | 'document' | 'run'

export const ICONS: Readonly<Record<IconName, readonly string[]>> = {
  play: ['M5.5 3.5 12 8l-6.5 4.5z'],
  pause: ['M6 3.5v9', 'M10 3.5v9'],
  stop: ['M4.25 4.25h7.5v7.5h-7.5z'],
  layout: ['M3.5 3.5h3.5v3.5H3.5z', 'M9 3.5h3.5v3.5H9z', 'M3.5 9h3.5v3.5H3.5z', 'M9 9h3.5v3.5H9z'],
  save: ['M3.5 3.5h7l2 2v7h-9z', 'M5.5 3.5v3h5v-3', 'M5.5 9.5h5v3h-5z'],
  list: ['M3 4.5h10', 'M3 8h10', 'M3 11.5h10'],
  document: ['M4 2.5h5l3 3v8H4z', 'M9 2.5v3h3'],
  run: ['M6 4.5 11 8l-5 3.5z'],
}
