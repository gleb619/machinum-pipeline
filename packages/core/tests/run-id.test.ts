import { describe, expect, it } from 'vitest'
import { RUN_ID_COLORS, crc32Hex, createRunId, familyFromSource } from '../src/run-id.js'

const RUN_ID_RE = /^([0-9a-f]{8})-(\d{8})-([a-z]+)-([a-z0-9]{4})$/

describe('crc32Hex', () => {
  it('matches the canonical CRC-32 test vector', () => {
    expect(crc32Hex('123456789')).toBe('cbf43926')
  })

  it('handles empty input and multi-byte text', () => {
    expect(crc32Hex('')).toBe('00000000')
    expect(crc32Hex('The quick brown fox jumps over the lazy dog')).toBe('414fa339')
    expect(crc32Hex('привет')).toMatch(/^[0-9a-f]{8}$/)
  })

  it('always returns eight lowercase hex digits', () => {
    for (const value of ['a', 'pipeline', 'definePipeline().from(...)']) {
      expect(crc32Hex(value)).toMatch(/^[0-9a-f]{8}$/)
    }
  })
})

describe('familyFromSource', () => {
  it('is stable for identical source text and differs for edited text', () => {
    const source = 'export default definePipeline({ id: "p" })'
    expect(familyFromSource(source)).toBe(crc32Hex(source))
    expect(familyFromSource(source)).toBe(familyFromSource(source))
    expect(familyFromSource(`${source}\n// edit`)).not.toBe(familyFromSource(source))
  })
})

describe('createRunId', () => {
  it('mints a filesystem-safe id with family, UTC date, color and suffix', () => {
    const source = 'export default definePipeline({ id: "p" })'
    const id = createRunId(source, new Date('2026-03-04T23:59:59.000Z'))
    const match = RUN_ID_RE.exec(id)
    expect(match).not.toBeNull()
    expect(match?.[1]).toBe(familyFromSource(source))
    expect(match?.[2]).toBe('20260304')
    expect(RUN_ID_COLORS).toContain(match?.[3])
  })

  it('does not collide across many runs of one source', () => {
    const source = 'export default definePipeline({ id: "p" })'
    const ids = new Set(Array.from({ length: 200 }, () => createRunId(source)))
    expect(ids.size).toBe(200)
    for (const id of ids) {
      expect(RUN_ID_RE.test(id)).toBe(true)
      expect(id.startsWith(`${familyFromSource(source)}-`)).toBe(true)
    }
  })
})
