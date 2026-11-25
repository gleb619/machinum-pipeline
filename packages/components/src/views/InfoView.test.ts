import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type InfoDocument, fetchInfo } from '../lib/info-api'
import InfoView from './InfoView.vue'

vi.mock('../lib/info-api', () => ({ fetchInfo: vi.fn() }))

const fetchMock = vi.mocked(fetchInfo)

const INFO: InfoDocument = {
  schemaVersion: 1,
  project: {
    name: 'demo-project',
    root: '/tmp/demo',
    configPath: '/tmp/demo/mt.json',
    configExists: true,
    imports: ['mt.extra.json'],
  },
  config: {
    project: { name: 'demo-project' },
    secrets: { envFile: 'config/credentials.txt', apiKey: '***' },
  },
  state: {
    root: '/tmp/demo/.mt',
    exists: true,
    totalBytes: 2_048,
    totalMb: 0.002,
    entries: [{ name: 'runs', type: 'dir', bytes: 2_048, mb: 0.002, files: 4 }],
    runs: {
      total: 2,
      byState: { running: 1, done: 1 },
      latest: {
        runId: 'run-a',
        pipelineId: 'pipelines/one.ts',
        state: 'running',
        startedAt: '2026-11-24T10:00:00.000Z',
      },
    },
    runList: [
      {
        runId: 'run-a',
        pipelineId: 'pipelines/one.ts',
        state: 'running',
        startedAt: '2026-11-24T10:00:00.000Z',
        updatedAt: '2026-11-24T10:05:00.000Z',
        durationMs: 300_000,
      },
      {
        runId: 'run-b',
        pipelineId: 'pipelines/one.ts',
        state: 'done',
        startedAt: '2026-11-24T09:00:00.000Z',
        updatedAt: '2026-11-24T09:01:00.000Z',
        durationMs: 60_000,
      },
    ],
  },
  secrets: {
    envFile: 'config/credentials.txt',
    envFilePresent: true,
    vaultFile: '/tmp/demo/.mt/vault.json',
    vaultPresent: false,
    masterKey: 'project',
  },
  runtime: { node: 'v22.0.0', platform: 'linux', arch: 'x64' },
  warnings: [],
}

beforeEach(() => {
  fetchMock.mockResolvedValue(INFO)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('InfoView', () => {
  it('shows a skeleton while /api/info loads', () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const wrapper = mount(InfoView)
    expect(wrapper.find('[data-testid="info-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="info-loading"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the project, state, runs, secrets and runtime cards', async () => {
    const wrapper = mount(InfoView)
    await flushPromises()

    expect(wrapper.get('[data-testid="info-project"]').text()).toContain('demo-project')
    expect(wrapper.get('[data-testid="info-project"]').text()).toContain('mt.extra.json')
    expect(wrapper.get('[data-testid="info-state"]').text()).toContain('runs · 2.0 KB')
    expect(wrapper.get('[data-testid="info-runs"]').text()).toContain('2 total')
    expect(wrapper.get('[data-testid="info-runs"]').text()).toContain('running 1 · done 1')
    expect(wrapper.get('[data-testid="info-runs"]').text()).toContain('run-a')
    expect(wrapper.get('[data-testid="info-secrets"]').text()).toContain('present')
    expect(wrapper.get('[data-testid="info-secrets"]').text()).toContain('project')
    expect(wrapper.get('[data-testid="info-secrets"]').text()).toContain('Values are masked')
    expect(wrapper.get('[data-testid="info-runtime"]').text()).toContain('v22.0.0')
    expect(wrapper.get('[data-testid="info-config"]').text()).toContain('apiKey')
    wrapper.unmount()
  })

  it('shows an error with Retry that refetches', async () => {
    fetchMock.mockRejectedValueOnce(new Error('HTTP 500'))
    const wrapper = mount(InfoView)
    await flushPromises()
    expect(wrapper.get('[data-testid="info-error"]').text()).toContain('HTTP 500')

    await wrapper.get('[data-testid="info-retry"]').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="info-project"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
