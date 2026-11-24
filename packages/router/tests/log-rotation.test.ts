import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { startLogRotation } from '../server/plugins/log-rotation.js'
import { setRouterConfig } from '../server/utils/router-config.js'

const FIVE_MB = 5 * 1024 * 1024

function utcDay(offsetDays: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

describe('log rotation schedule', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-router-rotation-'))
  })

  afterAll(async () => {
    setRouterConfig()
    await rm(dir, { recursive: true, force: true })
  })

  it('rotates the 5MB log and prunes expired day dirs after boot', async () => {
    const bootExpired = utcDay(-31)
    await mkdir(join(dir, bootExpired), { recursive: true })
    await writeFile(join(dir, bootExpired, 'log.jsonl'), '{}\n')
    setRouterConfig({ logDir: dir, retentionDays: 30 })

    const stop = startLogRotation({ intervalMs: 100 })
    try {
      // The boot pass proves rotation ran once; later work must be caught by the interval alone.
      await vi.waitFor(
        async () => {
          expect(await readdir(dir)).not.toContain(bootExpired)
        },
        { timeout: 5_000, interval: 25 },
      )

      const today = utcDay(0)
      const todayDir = join(dir, today)
      await mkdir(todayDir, { recursive: true })
      await writeFile(join(todayDir, 'log.jsonl'), 'x'.repeat(FIVE_MB + 1))

      const scheduledExpired = utcDay(-32)
      await mkdir(join(dir, scheduledExpired), { recursive: true })
      await writeFile(join(dir, scheduledExpired, 'log.jsonl'), '{}\n')

      await vi.waitFor(
        async () => {
          const files = await readdir(todayDir)
          expect(files.some((file) => file.startsWith('log-') && file.endsWith('.jsonl'))).toBe(
            true,
          )
          expect(await readdir(dir)).not.toContain(scheduledExpired)
        },
        { timeout: 5_000, interval: 25 },
      )
    } finally {
      stop()
    }
  })
})
