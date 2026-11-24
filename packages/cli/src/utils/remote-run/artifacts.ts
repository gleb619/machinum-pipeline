import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { type ResolvedRemoteConfig, syncProjectPull } from '../remote-client.js'
import type { RemoteRunLogger } from './types.js'

export async function pullArtifacts(
  config: ResolvedRemoteConfig,
  projectRoot: string,
  runId: string,
  logger: RemoteRunLogger,
  final: boolean,
): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await syncProjectPull({
        root: projectRoot,
        url: config.url,
        token: config.token,
        projectId: config.projectId,
        runId,
        force: true,
        allowVersionMismatch: true,
      })
      if (result.transferred > 0 || final) {
        logger.info('Remote artifacts pulled', {
          runId,
          transferred: result.transferred,
          bytes: result.bytes,
          final,
        })
      }
      return
    } catch (err) {
      lastError = err
      const message = err instanceof Error ? err.message : String(err)
      if (!/Size mismatch|Checksum mismatch/.test(message) || attempt === 2) break
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 100 * (attempt + 1)))
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError)
  if (final) throw new Error(`Failed to pull remote artifacts: ${message}`)
  logger.warn('Remote artifact pull failed; will retry', { runId, error: message })
}

export async function localEventOffset(projectRoot: string, runId: string): Promise<number> {
  try {
    return (await stat(resolve(projectRoot, '.mt', 'runs', runId, 'events.jsonl'))).size
  } catch {
    return 0
  }
}
