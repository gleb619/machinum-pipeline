import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function remoteStatePath(remoteRoot: string, projectId: string, runId: string): string {
  return join(remoteRoot, '.mt', 'remote', projectId, '.mt', 'runs', runId, 'state.json')
}

export async function waitForStateFile(
  statePath: string,
  wanted: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const raw = await readFile(statePath, 'utf8')
      if ((JSON.parse(raw) as { state?: string }).state === wanted) return
    } catch {
      // not written yet
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for run state ${wanted}`)
}
