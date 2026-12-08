import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import { type McpSurface, fetchMcpSurface } from '../lib/mcp-api'
import McpView from './McpView.vue'

vi.mock('../lib/mcp-api', () => ({ fetchMcpSurface: vi.fn() }))

const fetchSurfaceMock = vi.mocked(fetchMcpSurface)

const CONFIG = '{\n  "mcpServers": {}\n}\n'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve = (_value: T): void => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function surface(overrides: Partial<McpSurface> = {}): McpSurface {
  return {
    schemaVersion: 1,
    server: { name: 'mt-mcp', version: '0.1.0', protocolVersion: '2024-11-05' },
    transports: [
      {
        kind: 'stdio',
        command: 'mt mcp',
        description: 'Line-delimited JSON-RPC on stdin/stdout.',
        default: true,
      },
    ],
    capabilities: { tools: true, resources: true, prompts: false },
    methods: [
      { method: 'initialize', description: 'Handshake.' },
      { method: 'tools/call', description: 'Dispatch one tool.' },
    ],
    tools: [
      {
        name: 'pipelines.run',
        description: 'Start a pipeline run in the background.',
        args: [
          { name: 'file', type: 'string', required: true, description: 'Pipeline path' },
          { name: 'args', type: 'object', required: false, description: 'Factory arguments' },
        ],
      },
    ],
    resources: [
      {
        uri: 'mt://pipeline/<path>',
        name: 'pipeline',
        description: 'Pipeline module source.',
        mimeType: 'text/plain',
      },
    ],
    prompts: [],
    client: { path: 'claude_desktop_config.json', config: CONFIG },
    configured: false,
    configFiles: [],
    configWarnings: [],
    ...overrides,
  }
}

beforeEach(() => {
  fetchSurfaceMock.mockResolvedValue(surface())
})

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('McpView', () => {
  it('shows the loading string', () => {
    fetchSurfaceMock.mockReturnValue(new Promise<McpSurface>(() => {}))
    const wrapper = mount(McpView)
    expect(wrapper.get('[data-testid="mcp-loading"]').text()).toContain(TEXT.loadingMcp)
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    fetchSurfaceMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(McpView)
    await flushPromises()
    expect(wrapper.get('[data-testid="mcp-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="mcp-retry"]').trigger('click')
    await flushPromises()
    expect(fetchSurfaceMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="mcp-status"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('lists transports, methods, capabilities, tools, resources and prompts', async () => {
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-status"]').text()).toContain('mt-mcp')
    expect(wrapper.get('[data-testid="mcp-transport-stdio"]').text()).toContain('mt mcp')
    expect(wrapper.get('[data-testid="mcp-method-initialize"]').text()).toContain('Handshake.')
    expect(wrapper.get('[data-testid="mcp-method-tools-call"]').text()).toContain(
      'Dispatch one tool.',
    )

    expect(wrapper.get('[data-testid="mcp-capability-tools"]').text()).toBe('tools: advertised')
    expect(wrapper.get('[data-testid="mcp-capability-prompts"]').text()).toBe(
      'prompts: not advertised',
    )

    const tool = wrapper.get('[data-testid="mcp-tool-pipelines-run"]')
    expect(tool.text()).toContain('pipelines.run')
    expect(tool.text()).toContain('Start a pipeline run in the background.')
    expect(tool.get('[data-testid="mcp-tool-args"]').text()).toContain('file · required · string')
    expect(tool.get('[data-testid="mcp-tool-args"]').text()).toContain('args · object')

    expect(wrapper.get('[data-testid="mcp-resource-pipeline"]').text()).toContain(
      'mt://pipeline/<path>',
    )
    expect(wrapper.get('[data-testid="mcp-prompts-empty"]').text()).toContain(
      'No prompts advertised.',
    )
    expect(wrapper.get('[data-testid="mcp-snippet"]').text()).toBe(CONFIG.trim())
    expect(wrapper.get('[data-testid="mcp-snippet-path"]').text()).toBe(
      'claude_desktop_config.json',
    )
    wrapper.unmount()
  })

  it('shows the disabled state until a client config exists', async () => {
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-disabled"]').text()).toBe('not configured')
    expect(wrapper.get('[data-testid="mcp-disabled-notice"]').text()).toContain(
      'MCP server is not configured for this project.',
    )
    expect(wrapper.find('[data-testid="mcp-configured"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the configured files when the project carries a client config', async () => {
    fetchSurfaceMock.mockResolvedValue(
      surface({ configured: true, configFiles: ['.mcp.json', '.vscode/mcp.json'] }),
    )
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-configured"]').text()).toBe('configured')
    expect(wrapper.get('[data-testid="mcp-config-files"]').text()).toContain(
      '.mcp.json, .vscode/mcp.json',
    )
    expect(wrapper.find('[data-testid="mcp-disabled-notice"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a warning when a client config cannot be parsed', async () => {
    fetchSurfaceMock.mockResolvedValue(
      surface({ configured: false, configWarnings: ['.mcp.json: invalid JSON'] }),
    )
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-config-warnings"]').text()).toContain(
      '.mcp.json: invalid JSON',
    )
    expect(wrapper.get('[data-testid="mcp-disabled"]').text()).toBe('not configured')
    expect(wrapper.find('[data-testid="mcp-configured"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('labels every section with a count and an empty label', async () => {
    fetchSurfaceMock.mockResolvedValue(
      surface({ transports: [], methods: [], tools: [], resources: [], prompts: [] }),
    )
    const wrapper = mount(McpView)
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('Transports · 0 transports')
    expect(text).toContain('Methods · 0 methods')
    expect(text).toContain('Tools · 0 tools')
    expect(text).toContain('Resources · 0 resources')
    expect(text).toContain('Prompts · 0 prompts')
    expect(wrapper.get('[data-testid="mcp-transports-empty"]').text()).toContain(
      'No transports advertised.',
    )
    expect(wrapper.get('[data-testid="mcp-methods-empty"]').text()).toContain(
      'No methods advertised.',
    )
    expect(wrapper.get('[data-testid="mcp-tools-empty"]').text()).toContain('No tools advertised.')
    expect(wrapper.get('[data-testid="mcp-resources-empty"]').text()).toContain(
      'No resources advertised.',
    )
    expect(wrapper.get('[data-testid="mcp-prompts-empty"]').text()).toContain('No prompts')
    wrapper.unmount()
  })

  it('counts the listed sections', async () => {
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.text()).toContain('Transports · 1 transport')
    expect(wrapper.text()).toContain('Methods · 2 methods')
    expect(wrapper.text()).toContain('Tools · 1 tool')
    expect(wrapper.text()).toContain('Resources · 1 resource')
    wrapper.unmount()
  })

  it('shows the error state instead of a blank panel for a malformed payload', async () => {
    fetchSurfaceMock.mockRejectedValue(new Error('Unsupported MCP schema version: 2'))
    const wrapper = mount(McpView)
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-error"]').text()).toContain(
      'Unsupported MCP schema version: 2',
    )
    expect(wrapper.find('[data-testid="mcp-status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a response that arrives after a newer load', async () => {
    const wrapper = mount(McpView)
    await flushPromises()
    const first = deferred<McpSurface>()
    const second = deferred<McpSurface>()
    fetchSurfaceMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const handle = wrapper.vm as unknown as { load: () => Promise<void> }

    void handle.load()
    void handle.load()
    second.resolve(surface({ server: { name: 'newer', version: '1', protocolVersion: '1' } }))
    await flushPromises()
    first.resolve(surface({ server: { name: 'stale', version: '1', protocolVersion: '1' } }))
    await flushPromises()

    expect(wrapper.get('[data-testid="mcp-status"]').text()).toContain('newer')
    expect(wrapper.text()).not.toContain('stale')
    wrapper.unmount()
  })

  it('copies the client config and reports it through the toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(McpView)
    await flushPromises()

    await wrapper.get('[data-testid="mcp-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(CONFIG)
    expect(wrapper.emitted('toast')).toEqual([['Copied MCP client config']])
    wrapper.unmount()
  })

  it('reports a clipboard rejection instead of failing silently', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(McpView)
    await flushPromises()

    await wrapper.get('[data-testid="mcp-copy"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('toast')).toEqual([['Clipboard unavailable']])
    wrapper.unmount()
  })
})
