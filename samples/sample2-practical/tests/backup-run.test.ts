import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackupMeta, backupRun } from '../scripts/backup-run.js'

const roots: string[] = []

/** A throwaway book tree: two normalized chapters, no RU side yet. */
async function makeTree(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-backup-'))
  roots.push(root)
  await mkdir(join(root, 'chapters/normalized'), { recursive: true })
  await writeFile(join(root, 'chapters/normalized/chapter1.md'), '# One\n')
  await writeFile(join(root, 'chapters/normalized/chapter2.md'), '# Two\n')
  return root
}

async function readMeta(dir: string): Promise<BackupMeta> {
  return JSON.parse(await readFile(join(dir, 'meta.json'), 'utf-8')) as BackupMeta
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('backupRun', () => {
  it('copies the normalized chapters and records counts plus missing inputs', async () => {
    const root = await makeTree()
    const { dir } = await backupRun({ label: 'smoke', root })
    const meta = await readMeta(dir)

    expect(meta.label).toBe('smoke')
    expect(meta.counts.normalized).toBe(2)
    expect(meta.counts.ru).toBe(0)
    expect(meta.missing).toContain('chapters/ru')
    expect(meta.missing).toEqual([...new Set(meta.missing)])
    expect(meta.missing.filter((rel) => rel.startsWith('chapters/book'))).toHaveLength(1)
    await expect(stat(join(dir, 'chapters/normalized/chapter1.md'))).resolves.toBeTruthy()
  })

  it('refuses an existing label without force and keeps its files', async () => {
    const root = await makeTree()
    const first = await backupRun({ label: 'keep', root })
    await writeFile(join(first.dir, 'timings.json'), '{}\n')

    await expect(backupRun({ label: 'keep', root })).rejects.toThrow(/keep.*--force/)

    await expect(readFile(join(first.dir, 'timings.json'), 'utf-8')).resolves.toBe('{}\n')
    expect((await readMeta(first.dir)).label).toBe('keep')
  })

  it('replaces an existing backup cleanly with force', async () => {
    const root = await makeTree()
    const first = await backupRun({ label: 'repeat', root })
    await writeFile(join(first.dir, 'stale.txt'), 'gone\n')
    const second = await backupRun({ label: 'repeat', root, force: true })

    expect(second.dir).toBe(first.dir)
    await expect(stat(join(second.dir, 'stale.txt'))).rejects.toThrow()
    expect((await readMeta(second.dir)).counts.normalized).toBe(2)
  })

  it.each(['../x', 'a/b', ''])('rejects the unsafe label %j', async (label) => {
    const root = await makeTree()
    await expect(backupRun({ label, root })).rejects.toThrow()
  })
})
