import { afterEach, describe, expect, it } from 'vitest'
import { withProjectRootEnv } from './project-root-env.js'

const previous = process.env.MT_PROJECT_ROOT

afterEach(() => {
  if (previous === undefined) Reflect.deleteProperty(process.env, 'MT_PROJECT_ROOT')
  else process.env.MT_PROJECT_ROOT = previous
})

describe('withProjectRootEnv', () => {
  it('sets MT_PROJECT_ROOT during fn, then restores an existing value', async () => {
    process.env.MT_PROJECT_ROOT = '/before'
    const seen = await withProjectRootEnv('/served', async () => process.env.MT_PROJECT_ROOT)
    expect(seen).toBe('/served')
    expect(process.env.MT_PROJECT_ROOT).toBe('/before')
  })

  it('deletes MT_PROJECT_ROOT afterwards when it was unset', async () => {
    Reflect.deleteProperty(process.env, 'MT_PROJECT_ROOT')
    const seen = await withProjectRootEnv('/served', async () => process.env.MT_PROJECT_ROOT)
    expect(seen).toBe('/served')
    expect(process.env.MT_PROJECT_ROOT).toBeUndefined()
  })

  it('restores the previous value when fn throws', async () => {
    process.env.MT_PROJECT_ROOT = '/before'
    await expect(
      withProjectRootEnv('/served', async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(process.env.MT_PROJECT_ROOT).toBe('/before')
  })
})
