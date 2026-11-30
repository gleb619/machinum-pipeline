import { defineEventHandler } from 'h3'
import { buildFilterRegistry } from '../../../utils/filter-catalogue.js'
import { serveRootOf } from '../../../utils/sync-root.js'

/**
 * `GET /api/filters` → `{ schemaVersion, filters, warnings }` — the `filter://` catalogue behind
 * the Filters registry screen (T378).
 *
 * One row per name the served project can use: the process-wide code registry (builtins included
 * when the entry point imported `@mt/filters`, which `mt serve` does), the `mt.json -> filters`
 * declarations, and the `filter` steps of the declared pipelines, which supply `usedBy` and the
 * example URIs an author wrote. `pnpm filters --json` reads the built modules; this route reads the
 * live registry, so it answers for whatever the serving process actually resolved (builtins
 * included). The backend may not import `@mt/filters` itself (layers.arch test), so a builtin
 * appears through the registry, never through a direct import.
 *
 * A pipeline module that fails to load, or a `filters` entry that cannot be resolved, is named in
 * `warnings` instead of failing the request.
 */
export default defineEventHandler(async (event) => {
  const projectRoot = serveRootOf(event)
  return buildFilterRegistry(projectRoot)
})
