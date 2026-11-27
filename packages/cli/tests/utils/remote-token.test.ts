import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveRemoteToken } from '../../src/utils/remote-client.js'

const NAMES = ['MT_SERVE_TOKEN', 'MT_TEST_TOKEN_NAME', 'MT_TEST_TOKEN_TARGET']

describe('resolveRemoteToken', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const name of NAMES) {
      saved[name] = process.env[name]
      Reflect.deleteProperty(process.env, name)
    }
  })

  afterEach(() => {
    for (const name of NAMES) {
      const value = saved[name]
      if (value === undefined) Reflect.deleteProperty(process.env, name)
      else process.env[name] = value
    }
  })

  it('returns nothing without a ref or MT_SERVE_TOKEN', async () => {
    expect(await resolveRemoteToken(undefined)).toBeUndefined()
    expect(await resolveRemoteToken('   ')).toBeUndefined()
  })

  it('reads a bare ref as an environment variable name', async () => {
    process.env.MT_TEST_TOKEN_TARGET = 'from-name'
    expect(await resolveRemoteToken('MT_TEST_TOKEN_TARGET')).toBe('from-name')
    expect(await resolveRemoteToken('env:MT_TEST_TOKEN_TARGET')).toBe('from-name')
    await expect(resolveRemoteToken('MT_TEST_TOKEN_MISSING')).rejects.toThrow(/is not set/)
  })

  it('takes a plaintext MT_SERVE_TOKEN as the token itself', async () => {
    process.env.MT_SERVE_TOKEN = 'a6f3c1d0e9b8725413fc0a5d9e7b1c3f5a8d0e2b'
    expect(await resolveRemoteToken(undefined)).toBe('a6f3c1d0e9b8725413fc0a5d9e7b1c3f5a8d0e2b')
  })

  it('still resolves a ref form inside MT_SERVE_TOKEN', async () => {
    process.env.MT_SERVE_TOKEN = 'env:MT_TEST_TOKEN_NAME'
    process.env.MT_TEST_TOKEN_NAME = 'indirect'
    expect(await resolveRemoteToken(undefined)).toBe('indirect')
  })

  it('prefers an explicit ref over MT_SERVE_TOKEN', async () => {
    process.env.MT_SERVE_TOKEN = 'fallback-token'
    process.env.MT_TEST_TOKEN_TARGET = 'explicit-token'
    expect(await resolveRemoteToken('MT_TEST_TOKEN_TARGET')).toBe('explicit-token')
  })
})
