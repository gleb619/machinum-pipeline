import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { remoteStatePath, waitForStateFile } from './run.remote-wait.js'

const projectId = 'cli-remote-wait'
const created: string[] = []

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

async function createRunStatePath(runId: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-cli-remote-wait-'))
  created.push(root)
  const statePath = remoteStatePath(root, projectId, runId)
  await mkdir(dirname(statePath), { recursive: true })
  return statePath
}

describe('remote state wait helper', { timeout: 30_000 }, () => {
  it('stops at its deadline and names the wanted state', async () => {
    const statePath = await createRunStatePath('run-never-paused')
    await writeFile(statePath, JSON.stringify({ state: 'running' }))

    const started = Date.now()
    await expect(waitForStateFile(statePath, 'paused', 250)).rejects.toThrow(
      'Timed out waiting for run state paused',
    )
    expect(Date.now() - started).toBeGreaterThanOrEqual(200)
  })

  it('resolves when the wanted state is written', async () => {
    const statePath = await createRunStatePath('run-paused-late')

    const waiting = waitForStateFile(statePath, 'paused', 10_000)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await writeFile(statePath, JSON.stringify({ state: 'paused' }))

    await expect(waiting).resolves.toBeUndefined()
  })
})
