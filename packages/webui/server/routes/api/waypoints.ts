import { defineEventHandler } from 'h3'
import { WAYPOINT_SCHEMES } from '../../utils/waypoints.js'

/**
 * `GET /api/waypoints` — the URI-scheme registry behind the Waypoints screen (T377).
 *
 * The list is static data owned by the webui (see `utils/waypoints.ts` for why the server does not
 * import `@mt/waypoint`) and independent of the served project.
 */
export default defineEventHandler(() => WAYPOINT_SCHEMES)
