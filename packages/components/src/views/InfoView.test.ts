import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runInstall } from '../lib/chrome-api'
import { type InfoDocument, fetchInfo } from '../lib/info-api'
import { useNotifications } from '../lib/notifications'
import { noteApiDown, resetOnlineState } from '../lib/online'
import InfoView from './InfoView.vue'

vi.mock('../lib/info-api', () => ({ fetchInfo: vi.fn() }))
vi.mock('../lib/chrome-api', () => ({ runInstall: vi.fn() }))

const fetchMock = vi.mocked(fetchInfo)
const runInstallMock = vi.mocked(runInstall)
const notifications = useNotifications()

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
  notifications.clear()
  resetOnlineState()
  fetchMock.mockResolvedValue(INFO)
  runInstallMock.mockResolvedValue({ ok: true, message: 'Install script completed' })
})

afterEach(() => {
  notifications.clear()
  resetOnlineState()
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

  it('runs the install script from the project card and refreshes info', async () => {
    const installed: InfoDocument = {
      ...INFO,
      config: { ...INFO.config, scripts: { install: 'scripts/install.ts' } },
    }
    fetchMock.mockResolvedValue(installed)
    const wrapper = mount(InfoView)
    await flushPromises()

    const button = wrapper.get('[data-testid="info-install"]')
    expect(button.text()).toBe('Install project')
    await button.trigger('click')
    await flushPromises()

    expect(runInstallMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(notifications.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'success',
          source: 'install',
          title: 'Install script completed',
        }),
      ]),
    )
    wrapper.unmount()
  })

  it('reports a failed install without throwing', async () => {
    const installed: InfoDocument = {
      ...INFO,
      config: { ...INFO.config, scripts: { install: 'scripts/install.ts' } },
    }
    fetchMock.mockResolvedValue(installed)
    runInstallMock.mockRejectedValueOnce(new Error('HTTP 500'))
    const wrapper = mount(InfoView)
    await flushPromises()

    await wrapper.get('[data-testid="info-install"]').trigger('click')
    await flushPromises()

    expect(notifications.notifications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          source: 'install',
          title: 'Install failed',
          message: 'HTTP 500',
        }),
      ]),
    )
    wrapper.unmount()
  })

  it('disables install while offline and never calls the API', async () => {
    const installed: InfoDocument = {
      ...INFO,
      config: { ...INFO.config, scripts: { install: 'scripts/install.ts' } },
    }
    fetchMock.mockResolvedValue(installed)
    noteApiDown()
    const wrapper = mount(InfoView)
    await flushPromises()

    const button = wrapper.get('[data-testid="info-install"]')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('title')).toContain('Offline')

    await button.trigger('click')
    await flushPromises()
    expect(runInstallMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows a muted hint and warns once when no install script exists', async () => {
    const missing: InfoDocument = {
      ...INFO,
      config: { ...INFO.config, scripts: {} },
    }
    fetchMock.mockResolvedValue(missing)
    const wrapper = mount(InfoView)
    await flushPromises()

    const control = wrapper.get('[data-testid="info-install"]')
    expect(control.text()).toBe('No install script')
    expect(control.element.tagName).toBe('SPAN')
    expect(control.classes()).toContain('text-gray-400')

    const warnings = notifications.notifications.filter(
      (entry) => entry.title === 'Project is not installed',
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toEqual(expect.objectContaining({ severity: 'warning', source: 'info' }))
    wrapper.unmount()
  })
})
