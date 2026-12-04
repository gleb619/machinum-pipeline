import { describe, expect, it } from 'vitest'
import { createApp, defineComponent, h } from 'vue'
import { BUTTONS, stateLabel } from '../lib/contract'
import { HOST_KEY, useHost } from './host'
import { httpHost } from './http-host'
import { createMockHost } from './mock-host'

function appWith(host: ReturnType<typeof createMockHost> | null) {
  const app = createApp(defineComponent({ render: () => h('div') }))
  if (host) app.provide(HOST_KEY, host)
  return app
}

describe('useHost', () => {
  it('falls back to the HTTP host without a provider', () => {
    const app = appWith(null)
    expect(app.runWithContext(useHost)).toBe(httpHost)
  })

  it('resolves the provided adapter', () => {
    const mock = createMockHost()
    const app = appWith(mock)
    expect(app.runWithContext(useHost)).toBe(mock)
  })
})

describe('mock host labels', () => {
  it('serves the shared label contract', async () => {
    const mock = createMockHost({ pipelines: [{ path: 'a.ts', declared: 'a.ts' }] })
    const app = appWith(mock)
    const host = app.runWithContext(useHost)
    expect(await host.listPipelines()).toEqual([{ path: 'a.ts', declared: 'a.ts' }])
    expect(stateLabel('running')).toBe('RUNNING')
    expect(BUTTONS.run).toBe('Run')
  })
})
