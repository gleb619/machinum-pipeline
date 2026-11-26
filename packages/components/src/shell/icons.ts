/**
 * Inline 16x16 icon set for the studio shell.
 *
 * Every entry is a list of `<path d>` values drawn on a `0 0 16 16` viewBox with
 * `fill="none"`, `stroke="currentColor"`, round caps and joins. Keeping the path data here
 * (instead of an icon package) keeps the shell dependency-free and lets tests assert that a
 * button/icon slot renders an `<svg>`.
 *
 * `*Solid` entries are drawn with `fill="currentColor"` and no stroke: playback controls read
 * better as solid glyphs at 14 px than as hollow outlines.
 */

export type IconName =
  | 'play'
  | 'pause'
  | 'stop'
  | 'layout'
  | 'save'
  | 'list'
  | 'document'
  | 'run'
  | 'playSolid'
  | 'pauseSolid'
  | 'stopSolid'
  | 'info'
  | 'router'
  | 'workers'
  | 'tools'
  | 'waypoints'
  | 'filters'
  | 'vault'
  | 'skill'
  | 'mcp'
  | 'settings'
  | 'inspect'
  | 'install'
  | 'tabs'
  | 'chat'
  | 'history'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronRight'

export const ICONS: Readonly<Record<IconName, readonly string[]>> = {
  play: ['M5.5 3.5 12 8l-6.5 4.5z'],
  pause: ['M6 3.5v9', 'M10 3.5v9'],
  stop: ['M4.25 4.25h7.5v7.5h-7.5z'],
  layout: ['M3.5 3.5h3.5v3.5H3.5z', 'M9 3.5h3.5v3.5H9z', 'M3.5 9h3.5v3.5H3.5z', 'M9 9h3.5v3.5H9z'],
  save: ['M3.5 3.5h7l2 2v7h-9z', 'M5.5 3.5v3h5v-3', 'M5.5 9.5h5v3h-5z'],
  list: ['M3 4.5h10', 'M3 8h10', 'M3 11.5h10'],
  document: ['M4 2.5h5l3 3v8H4z', 'M9 2.5v3h3'],
  run: ['M6 4.5 11 8l-5 3.5z'],
  playSolid: ['M5 3.2 12.5 8 5 12.8z'],
  pauseSolid: ['M5 3.5h2.2v9H5z', 'M8.8 3.5H11v9H8.8z'],
  stopSolid: ['M4.5 4.5h7v7h-7z'],
  info: ['M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z', 'M8 7.25v3.25', 'M8 5.25h.01'],
  router: ['M3 5h7', 'M8 3l2 2-2 2', 'M13 11H6', 'M8 9l-2 2 2 2'],
  workers: ['M8 2.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z', 'M2.5 13.5c0-2.5 2.5-4 5.5-4s5.5 1.5 5.5 4'],
  tools: ['M10.5 3.5l2 2-6 6-2-2z', 'M4 12l-1 1', 'M9.5 2.5l4 4'],
  waypoints: ['M8 14s4.5-4.3 4.5-7.2a4.5 4.5 0 1 0-9 0C3.5 9.7 8 14 8 14z', 'M8 5v3', 'M8 9.5h.01'],
  filters: ['M3 4h10l-4 5v3.5l-2-1V9z'],
  vault: ['M4.5 7.5h7v6h-7z', 'M6 7.5V6a2 2 0 1 1 4 0v1.5', 'M8 9.75v1.5'],
  skill: ['M4 3.5h8v9H4z', 'M6 6h4', 'M6 9h4', 'M9.5 2.5v2'],
  mcp: ['M5 3.5h6v4H5z', 'M8 7.5v2', 'M4 12.5h8', 'M4 10.5v2', 'M12 10.5v2'],
  settings: [
    'M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
    'M8 2.5v1.5',
    'M8 12v1.5',
    'M2.5 8H4',
    'M12 8h1.5',
  ],
  inspect: ['M7 3.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z', 'M9.5 9.5 13 13'],
  install: ['M8 3v6', 'M5.5 6.5 8 9l2.5-2.5', 'M3.5 12.5h9'],
  tabs: ['M3 5h7v7H3z', 'M6 3h7v7'],
  chat: ['M3 3.5h10v7H7.5L5.5 13v-2.5H3z'],
  history: ['M2.5 8a5.5 5.5 0 1 0 1.7-4', 'M2.5 3.5v3.5H6', 'M8 5v3.2l2.2 1.3'],
  chevronDown: ['M4.5 6.5 8 10l3.5-3.5'],
  chevronLeft: ['M10 3.5 5.5 8l4.5 4.5'],
  chevronRight: ['M6 3.5 10.5 8 6 12.5'],
}
