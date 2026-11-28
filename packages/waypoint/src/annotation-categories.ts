/**
 * Canonical category names for `@mt/waypoint`.
 *
 * `category([...])` annotations are dev markers: grep `category([` or run
 * `pnpm annotations --kind category` to find waypoints by role. They carry no
 * runtime behaviour and are optional for user-defined waypoints.
 */
export const WAYPOINT_CATEGORIES = Object.freeze([
  'storage',
  'transport',
  'buffer',
  'generator',
  'events',
  'sink',
  'workspace',
] as const)

export type WaypointCategory = (typeof WAYPOINT_CATEGORIES)[number]
