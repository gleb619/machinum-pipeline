import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type FilterRegistry,
  type FilterRegistryEntry,
  type ToolRegistry,
  type ToolRegistryEntry,
  type WaypointInfo,
  listFilters,
  listTools,
  listWaypoints,
} from '../lib/api'
import { TEXT } from '../lib/contract'
import { type SecretBackendInfo, type SecretsInventory, fetchSecrets } from '../lib/secrets-api'
import SidebarRegistryPanel from './SidebarRegistryPanel.vue'

vi.mock('../lib/api', () => ({
  listTools: vi.fn(),
  listWaypoints: vi.fn(),
  listFilters: vi.fn(),
}))
vi.mock('../lib/secrets-api', () => ({ fetchSecrets: vi.fn() }))

const listToolsMock = vi.mocked(listTools)
const listWaypointsMock = vi.mocked(listWaypoints)
const listFiltersMock = vi.mocked(listFilters)
const fetchSecretsMock = vi.mocked(fetchSecrets)

function tool(overrides: Partial<ToolRegistryEntry> = {}): ToolRegistryEntry {
  return {
    name: 'chapter-validator',
    source: 'pipelines/books.ts',
    version: '2.1.0',
    categories: ['validator'],
    description: 'Validates a chapter against the ladder.',
    cacheable: true,
    idempotent: true,
    args: [],
    usedBy: ['pipelines/books.ts'],
    ...overrides,
  }
}

function waypoint(overrides: Partial<WaypointInfo> = {}): WaypointInfo {
  return {
    scheme: 'jsonl',
    id: 'WT001',
    category: 'storage',
    lifestyle: 'resumable',
    source: true,
    target: true,
    description: 'JSONL file source and target.',
    example: 'jsonl://./input/*.jsonl',
    docs: [],
    samples: [],
    ...overrides,
  }
}

function filter(overrides: Partial<FilterRegistryEntry> = {}): FilterRegistryEntry {
  return {
    name: 'long-enough',
    uri: 'filter://long-enough',
    usage: 'filter://long-enough/<n>',
    kind: 'code',
    binding: null,
    target: null,
    description: 'Keeps strings at least <n> characters long',
    appliesTo: 'string',
    stateful: false,
    params: [],
    examples: [],
    usedBy: [],
    ...overrides,
  }
}

function backend(overrides: Partial<SecretBackendInfo> = {}): SecretBackendInfo {
  return {
    prefix: 'secrets:',
    label: 'Encrypted secrets store',
    description: 'Built-in store.',
    enabled: true,
    present: true,
    location: '~/.mt/secrets.json',
    keys: [],
    warning: null,
    ...overrides,
  }
}

const TOOLS: ToolRegistry = {
  schemaVersion: 1,
  tools: [tool(), tool({ name: 'word-counter', categories: ['text'], usedBy: [] })],
  warnings: [],
}
const WAYPOINTS: WaypointInfo[] = [waypoint()]
const FILTERS: FilterRegistry = { schemaVersion: 1, filters: [filter()], warnings: [] }
const SECRETS: SecretsInventory = {
  schemaVersion: 1,
  backends: [
    backend({
      keys: [
        {
          name: 'openrouter',
          present: true,
          references: [{ file: '.mt/vault.json', path: 'entries.openrouter.apiKey' }],
        },
      ],
    }),
  ],
  warnings: [],
}

function mountPanel(
  kind: 'tools' | 'waypoints' | 'filters' | 'annotations' | 'vault',
  testId = `sidebar-${kind}-panel`,
) {
  return mount(SidebarRegistryPanel, {
    props: { kind, testId, screen: kind === 'vault' ? 'vault' : kind },
  })
}

beforeEach(() => {
  listToolsMock.mockResolvedValue(TOOLS)
  listWaypointsMock.mockResolvedValue(WAYPOINTS)
  listFiltersMock.mockResolvedValue(FILTERS)
  fetchSecretsMock.mockResolvedValue(SECRETS)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('SidebarRegistryPanel', () => {
  it('shows the tools loading string', () => {
    listToolsMock.mockReturnValue(new Promise<ToolRegistry>(() => {}))
    const wrapper = mountPanel('tools')
    expect(wrapper.get('[data-testid="sidebar-tools-panel-loading"]').text()).toContain(
      TEXT.loadingTools,
    )
    wrapper.unmount()
  })

  it('shows an error with a retry that refetches', async () => {
    listToolsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mountPanel('tools')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-tools-panel-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="sidebar-tools-panel-retry"]').trigger('click')
    await flushPromises()
    expect(listToolsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).toContain(
      'chapter-validator',
    )
    wrapper.unmount()
  })

  it('shows the empty string when the endpoint returns no tools', async () => {
    listToolsMock.mockResolvedValue({ schemaVersion: 1, tools: [], warnings: [] })
    const wrapper = mountPanel('tools')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-tools-panel-empty"]').text()).toContain(TEXT.noTools)
    wrapper.unmount()
  })

  it('renders tool rows, searches them and opens the screen', async () => {
    const wrapper = mountPanel('tools')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).toContain(
      'chapter-validator',
    )

    await wrapper.get('[data-testid="sidebar-tools-panel-search"]').setValue('word')
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).toContain('word-counter')
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).not.toContain(
      'chapter-validator',
    )

    await wrapper.get('[data-testid="sidebar-tools-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['tools']])
    wrapper.unmount()
  })

  it('renders waypoint and filter rows from their endpoints', async () => {
    const waypoints = mountPanel('waypoints')
    await flushPromises()
    expect(waypoints.get('[data-testid="sidebar-waypoints-panel-list"]').text()).toContain('jsonl:')

    const filters = mountPanel('filters')
    await flushPromises()
    expect(filters.get('[data-testid="sidebar-filters-panel-list"]').text()).toContain(
      'filter://long-enough',
    )
    waypoints.unmount()
    filters.unmount()
  })

  it('combines tools, waypoints and filters for the annotations panel', async () => {
    const wrapper = mountPanel('annotations')
    await flushPromises()
    expect(listToolsMock).toHaveBeenCalledTimes(1)
    expect(listWaypointsMock).toHaveBeenCalledTimes(1)
    expect(listFiltersMock).toHaveBeenCalledTimes(1)

    const list = wrapper.get('[data-testid="sidebar-annotations-panel-list"]').text()
    expect(list).toContain('chapter-validator')
    expect(list).toContain('jsonl:')
    expect(list).toContain('filter://long-enough')

    await wrapper.get('[data-testid="sidebar-annotations-panel-search"]').setValue('jsonl')
    expect(wrapper.get('[data-testid="sidebar-annotations-panel-list"]').text()).not.toContain(
      'filter://long-enough',
    )
    wrapper.unmount()
  })

  it('renders vault backends and key names', async () => {
    const wrapper = mountPanel('vault')
    await flushPromises()
    const list = wrapper.get('[data-testid="sidebar-vault-panel-list"]').text()
    expect(list).toContain('secrets: Encrypted secrets store')
    expect(list).toContain('secrets:openrouter')
    expect(list).toContain('present')
    wrapper.unmount()
  })

  it('renders registry warnings instead of dropping them', async () => {
    listToolsMock.mockResolvedValue({
      schemaVersion: 1,
      tools: [tool()],
      warnings: ['pipelines/broken.ts: Cannot find module'],
    })
    const wrapper = mountPanel('tools')
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-tools-panel-warnings"]').text()).toContain(
      'pipelines/broken.ts: Cannot find module',
    )
    wrapper.unmount()
  })

  it('names the likely cause when the endpoint returns no rows', async () => {
    listWaypointsMock.mockResolvedValue([])
    const waypoints = mountPanel('waypoints')
    await flushPromises()
    expect(waypoints.get('[data-testid="sidebar-waypoints-panel-empty"]').text()).toContain(
      '@mt/waypoint',
    )

    listFiltersMock.mockResolvedValue({ schemaVersion: 1, filters: [], warnings: [] })
    const filters = mountPanel('filters')
    await flushPromises()
    expect(filters.get('[data-testid="sidebar-filters-panel-empty"]').text()).toContain(
      '@mt/filters',
    )
    waypoints.unmount()
    filters.unmount()
  })

  it('shows tool version and argument count, waypoint example and filter example', async () => {
    const tools = mountPanel('tools')
    await flushPromises()
    const toolRow = tools.get('[data-testid="sidebar-tools-panel-row-tool:chapter-validator"]')
    expect(toolRow.text()).toContain('v2.1.0')
    expect(toolRow.text()).toContain('0 args')

    const waypoints = mountPanel('waypoints')
    await flushPromises()
    const waypointRow = waypoints.get('[data-testid="sidebar-waypoints-panel-row-waypoint:jsonl"]')
    expect(waypointRow.text()).toContain('jsonl://./input/*.jsonl')
    expect(waypointRow.attributes('title')).toContain('JSONL file source and target.')

    listFiltersMock.mockResolvedValue({
      schemaVersion: 1,
      filters: [filter({ examples: ['filter://long-enough/20'] })],
      warnings: [],
    })
    const filters = mountPanel('filters')
    await flushPromises()
    expect(
      filters.get('[data-testid="sidebar-filters-panel-row-filter:long-enough"]').text(),
    ).toContain('filter://long-enough/20')
    tools.unmount()
    waypoints.unmount()
    filters.unmount()
  })

  it('hands the selected tool name to the Lab screen from a row click', async () => {
    const wrapper = mountPanel('tools', 'sidebar-lab-panel')
    await wrapper.setProps({ screen: 'lab' })
    await flushPromises()
    await wrapper.get('[data-testid="sidebar-lab-panel-row-tool:word-counter"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['lab', 'word-counter']])
    wrapper.unmount()
  })
})
