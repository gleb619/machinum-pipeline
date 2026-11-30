import { defineEventHandler } from 'h3'
import { sendJsonError } from '../../utils/declared-pipeline.js'
import { buildSecretsInventory } from '../../utils/secrets-inventory.js'
import { serveRootOf } from '../../utils/sync-root.js'

/**
 * `GET /api/secrets` — read-only vault inventory behind the Vault screen (T379).
 *
 * Returns backend status and key names/references only. Secret values are never read into the
 * response; a malformed config or an unreadable backend is reported as a warning on its card.
 */
export default defineEventHandler(async (event) => {
  try {
    return await buildSecretsInventory(serveRootOf(event))
  } catch (error) {
    return sendJsonError(event, error)
  }
})
