import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import { type McpSurface, fetchMcpSurface } from '../lib/mcp-api'
import SidebarMcpPanel from './SidebarMcpPanel.vue'

vi.mock('../lib/mcp-api', () => ({ fetchMcpSurface: vi.fn() }))

const fetchMcpMock = vi.mocked(fetchMcpSurface)

function surface(overrides: Partial<McpSurface> = {}): McpSurface {
  return {
    schemaVersion: 1,
    server: { name: 'mt', version: '0.1.0', protocolVersion: '2024-11-05' },
    transports: [
      {
        kind: 'stdio',
        command: 'mt mcp',
        description: 'Standard input/output transport.',
        default: true,
      },
    ],
    capabilities: { tools: true, resources: true, prompts: true },
    methods: [{ method: 'tools/list', description: 'List exposed tools.' }],
    tools: [{ name: 'run_pipeline', description: 'Start a run.', args: [] }],
    resources: [
      {
        uri: 'mt://runs',
        name: 'runs',
        description: 'Run records.',
        mimeType: 'application/json',
      },
    ],
    prompts: [{ name: 'summarize-run', description: 'Summarize a run.' }],
    client: { path: '.mcp.json', config: '{}' },
    configured: true,
    configFiles: ['.mcp.json'],
    configWarnings: [],
    ...overrides,
  }
}

beforeEach(() => {
  fetchMcpMock.mockResolvedValue(surface())
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('SidebarMcpPanel', () => {
  it('shows the loading string', () => {
    fetchMcpMock.mockReturnValue(new Promise<McpSurface>(() => {}))
    const wrapper = mount(SidebarMcpPanel)
    expect(wrapper.get('[data-testid="sidebar-mcp-loading"]').text()).toContain(TEXT.loadingMcp)
    wrapper.unmount()
  })

  it('shows an error with a retry that refetches', async () => {
    fetchMcpMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-mcp-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="sidebar-mcp-retry"]').trigger('click')
    await flushPromises()
    expect(fetchMcpMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="sidebar-mcp-status"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the empty state when no groups are listed', async () => {
    fetchMcpMock.mockResolvedValue(
      surface({ transports: [], tools: [], resources: [], prompts: [] }),
    )
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-mcp-empty"]').text()).toContain('No MCP')
    wrapper.unmount()
  })

  it('labels each empty section with a count', async () => {
    fetchMcpMock.mockResolvedValue(
      surface({ transports: [], tools: [], resources: [], prompts: [] }),
    )
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('Transports · 0')
    expect(text).toContain('Tools · 0')
    expect(text).toContain('Resources · 0')
    expect(text).toContain('Prompts · 0')
    expect(wrapper.get('[data-testid="sidebar-mcp-transports-empty"]').text()).toBe('None listed.')
    expect(wrapper.get('[data-testid="sidebar-mcp-tools-empty"]').text()).toBe('None listed.')
    expect(wrapper.get('[data-testid="sidebar-mcp-resources-empty"]').text()).toBe('None listed.')
    expect(wrapper.get('[data-testid="sidebar-mcp-prompts-empty"]').text()).toBe('None listed.')
    wrapper.unmount()
  })

  it('promises only the compact summary it shows', async () => {
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()

    const copy = wrapper.get('p').text()
    expect(copy).toContain('at a glance')
    expect(copy).not.toContain('client snippet')
    wrapper.unmount()
  })

  it('shows a warning when a client config cannot be parsed', async () => {
    fetchMcpMock.mockResolvedValue(
      surface({ configured: false, configFiles: [], configWarnings: ['.mcp.json: invalid JSON'] }),
    )
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar-mcp-config-warnings"]').text()).toContain(
      '.mcp.json: invalid JSON',
    )
    expect(wrapper.get('[data-testid="sidebar-mcp-status"]').text()).toContain('not configured')
    wrapper.unmount()
  })

  it('renders transports, tools, resources and prompts, then opens the screen', async () => {
    const wrapper = mount(SidebarMcpPanel)
    await flushPromises()

    expect(wrapper.get('[data-testid="sidebar-mcp-transports"]').text()).toContain('stdio · mt mcp')
    expect(wrapper.get('[data-testid="sidebar-mcp-tools"]').text()).toContain('run_pipeline')
    expect(wrapper.get('[data-testid="sidebar-mcp-resources"]').text()).toContain('mt://runs')
    expect(wrapper.get('[data-testid="sidebar-mcp-prompts"]').text()).toContain('summarize-run')

    await wrapper.get('[data-testid="sidebar-mcp-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['mcp']])
    wrapper.unmount()
  })
})
