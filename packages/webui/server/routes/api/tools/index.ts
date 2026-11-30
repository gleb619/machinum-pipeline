import { defineEventHandler } from 'h3'
import { serveRootOf } from '../../../utils/sync-root.js'
import { buildToolRegistry } from '../../../utils/tool-catalogue.js'

/**
 * `GET /api/tools` → `{ schemaVersion, tools, warnings }` — the tool catalogue behind the Tools
 * registry screen (T376).
 *
 * One row per tool used anywhere in the served project: name, declaring pipeline (`source`),
 * categories, description, version, cacheability, declared args and every pipeline that uses it.
 * Equivalent to `mt tools list --json` for the project's own tools; the `@mt/tools` built-in
 * barrel is not importable from the backend (layers.arch test), so a built-in only shows up where
 * a declared pipeline uses it.
 *
 * A pipeline module that fails to load is listed in `warnings` instead of failing the request.
 */
export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  return buildToolRegistry(projectRoot)
})
