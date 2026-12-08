import { defineEventHandler } from 'h3'
import { buildMcpSurface } from '../../utils/mcp-catalogue.js'
import { serveRootOf } from '../../utils/sync-root.js'

/**
 * `GET /api/mcp` — the MCP surface behind the MCP screen (T381).
 *
 * Lists transports, methods, tools, resource URI shapes and prompts without invoking any MCP
 * handler. `configured` reports whether a project MCP client config registers a server that
 * launches `mt mcp`; the screen shows its disabled state when none does.
 */
export default defineEventHandler((event) => buildMcpSurface(serveRootOf(event)))
