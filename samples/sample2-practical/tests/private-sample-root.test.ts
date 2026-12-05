import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BOOK_DIR, CHAPTERS, SAMPLE_DIR, clean, privateSampleRoot } from './helpers.js'

let first: string
let second: string

beforeAll(async () => {
  first = await privateSampleRoot('isolation-first')
  second = await privateSampleRoot('isolation-second')
})

afterAll(async () => {
  await Promise.all([clean(first), clean(second)])
})

describe('privateSampleRoot', () => {
  it('gives every run a distinct chapters directory outside the sample tree', () => {
    expect(first.startsWith(SAMPLE_DIR)).toBe(true)
    expect(join(first, 'chapters')).not.toBe(join(second, 'chapters'))
    expect(join(first, 'chapters')).not.toBe(CHAPTERS)
    expect(join(second, 'chapters')).not.toBe(CHAPTERS)
  })

  it('anchors book2 absolutely and drops operator imports', async () => {
    const config = JSON.parse(await readFile(join(first, 'mt.json'), 'utf-8')) as {
      imports?: unknown
      uris: { book2: string }
    }
    expect(config.imports).toBeUndefined()
    expect(config.uris.book2).toBe(`chapter://${BOOK_DIR}`)
    expect(existsSync(BOOK_DIR)).toBe(true)
  })

  it('keeps writes inside the private root', async () => {
    const marker = `private-root-marker-${process.pid}.md`
    await mkdir(join(first, 'chapters'), { recursive: true })
    await writeFile(join(first, 'chapters', marker), 'private\n', 'utf-8')
    expect(await readdir(join(second, 'chapters'))).not.toContain(marker)
    expect(await readdir(CHAPTERS)).not.toContain(marker)
  })
})
