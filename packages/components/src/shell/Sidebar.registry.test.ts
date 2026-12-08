import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AnnotationRegistry,
  type AnnotationRegistryRow,
  type FilterRegistry,
  type FilterRegistryEntry,
  type PipelineInfo,
  type RunInfo,
  type ToolRegistry,
  type ToolRegistryEntry,
  type WaypointInfo,
  listAnnotations,
  listFilters,
  listTools,
  listWaypoints,
} from '../lib/api'
import { type McpSurface, fetchMcpSurface } from '../lib/mcp-api'
import { type SecretBackendInfo, type SecretsInventory, fetchSecrets } from '../lib/secrets-api'
import { type SkillSurface, fetchSkillSurface } from '../lib/skill-api'
import type { ViewName } from '../workspace/routes'
import Sidebar from './Sidebar.vue'

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    listTools: vi.fn(),
    listWaypoints: vi.fn(),
    listFilters: vi.fn(),
    listAnnotations: vi.fn(),
  }
})
vi.mock('../lib/secrets-api', () => ({ fetchSecrets: vi.fn() }))
vi.mock('../lib/skill-api', () => ({ fetchSkillSurface: vi.fn() }))
vi.mock('../lib/mcp-api', () => ({ fetchMcpSurface: vi.fn() }))

const listToolsMock = vi.mocked(listTools)
const listWaypointsMock = vi.mocked(listWaypoints)
const listFiltersMock = vi.mocked(listFilters)
const listAnnotationsMock = vi.mocked(listAnnotations)
const fetchSecretsMock = vi.mocked(fetchSecrets)
const fetchSkillMock = vi.mocked(fetchSkillSurface)
const fetchMcpMock = vi.mocked(fetchMcpSurface)

const PIPELINES = [
  { path: 'samples/demo.ts', declared: 'samples/demo.ts' },
  { path: 'samples/other.ts', declared: 'samples/other.ts' },
]

const RUNS = [{ id: 'abcdef12-3456', state: 'running' }]

function tool(overrides: Partial<ToolRegistryEntry> = {}): ToolRegistryEntry {
  return {
    name: 'chapter-validator',
    source: 'pipelines/books.ts',
    version: '2.1.0',
    categories: ['validator', 'markdown'],
    description: 'Validates a chapter against the ladder.',
    cacheable: true,
    idempotent: true,
    args: [],
    usedBy: ['pipelines/books.ts', 'pipelines/notes.ts'],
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
    docs: ['docs/steering/waypoint/reference.md'],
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
    examples: ['filter://long-enough/20'],
    usedBy: ['pipelines/books.ts'],
    ...overrides,
  }
}

function backend(overrides: Partial<SecretBackendInfo> = {}): SecretBackendInfo {
  return {
    prefix: 'secrets:',
    label: 'Encrypted secrets store',
    description: 'Built-in AES-256-GCM store; references use secrets:<name>.',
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
  tools: [
    tool(),
    tool({
      name: 'word-counter',
      description: 'Counts words in a chapter.',
      categories: ['text'],
      usedBy: [],
    }),
  ],
  warnings: [],
}

const WAYPOINTS: WaypointInfo[] = [waypoint()]

const FILTERS: FilterRegistry = { schemaVersion: 1, filters: [filter()], warnings: [] }

function annotation(overrides: Partial<AnnotationRegistryRow> = {}): AnnotationRegistryRow {
  return {
    id: 'tool:TL001:chapter-validator',
    kind: 'tool',
    annotationId: 'TL001',
    categories: ['validator'],
    name: 'chapter-validator',
    description: 'Validates a chapter.',
    refs: ['docs/steering/tools.md'],
    target: 'chapter-validator',
    ...overrides,
  }
}

const ANNOTATIONS: AnnotationRegistry = {
  schemaVersion: 1,
  available: true,
  generatedAt: '2026-12-07T14:15:53.025Z',
  rows: [
    annotation(),
    annotation({
      id: 'waypoint:WT001:createJsonlSource',
      kind: 'waypoint',
      annotationId: 'WT001',
      categories: ['storage'],
      name: 'jsonl',
      description: 'JSONL file source.',
      refs: [],
      target: 'createJsonlSource',
    }),
    annotation({
      id: 'filter:FT001:longEnough',
      kind: 'filter',
      annotationId: 'FT001',
      categories: ['text'],
      name: 'long-enough',
      description: 'Keeps strings long enough.',
      refs: [],
      target: 'longEnough',
    }),
  ],
  warnings: [],
}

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
  plaintext: [],
  warnings: [],
}

const SKILL: SkillSurface = {
  schemaVersion: 1,
  source: 'docs/SKILL.md',
  sourceKind: 'doc',
  available: true,
  version: '1.58.0',
  text: '# mt',
  hash: 'a'.repeat(64),
  bytes: 2048,
  drift: { status: 'ok', detail: 'docs/SKILL.md matches the copy mt skill prints.' },
  installTargets: [
    { name: 'agents', dir: '.agent/skills/mt', command: 'mt skill --install --target agents' },
  ],
}

const MCP: McpSurface = {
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
}

beforeEach(() => {
  listToolsMock.mockResolvedValue(TOOLS)
  listWaypointsMock.mockResolvedValue(WAYPOINTS)
  listFiltersMock.mockResolvedValue(FILTERS)
  listAnnotationsMock.mockResolvedValue(ANNOTATIONS)
  fetchSecretsMock.mockResolvedValue(SECRETS)
  fetchSkillMock.mockResolvedValue(SKILL)
  fetchMcpMock.mockResolvedValue(MCP)
})

/** Attached wrappers must be unmounted or their window keydown listeners outlive the test. */
const mounted: { unmount(): void }[] = []

function mountSidebar(
  overrides: Partial<{
    collapsed: boolean
    panel: ViewName | null
    activeView: ViewName | null
    activeRoute: ViewName | null
    pipelines: PipelineInfo[]
    runs: RunInfo[]
    activeDoc: string | null
    activeRun: string | null
  }> = {},
) {
  const wrapper = mount(Sidebar, {
    // Ctrl+B is a window-level shortcut (§10.3); a detached wrapper can never bubble a keydown
    // to it, so the sidebar has to live in the document.
    attachTo: document.body,
    props: {
      collapsed: overrides.collapsed ?? false,
      panel: overrides.panel ?? 'pipelines',
      // T467: the body follows the route, so mirror the panel unless a test pins the screen.
      activeView:
        overrides.activeView === undefined
          ? (overrides.panel ?? 'pipelines')
          : overrides.activeView,
      activeRoute: overrides.activeRoute,
      pipelines: overrides.pipelines ?? PIPELINES,
      runs: overrides.runs ?? RUNS,
      activeDoc: overrides.activeDoc ?? null,
      activeRun: overrides.activeRun ?? null,
    },
  })
  mounted.push(wrapper)
  return wrapper
}

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('Sidebar registry panels', () => {
  it('exposes stable rail ids for the registry stubs', () => {
    const wrapper = mountSidebar()
    for (const name of ['tools', 'waypoints', 'filters', 'annotations', 'vault', 'skill', 'mcp']) {
      expect(wrapper.find(`[data-testid="sidebar-${name}"]`).exists()).toBe(true)
    }
  })

  it('renders live tool rows in the registry panel and opens its screen', async () => {
    const wrapper = mountSidebar({ panel: 'tools' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-tools-panel"]')
    expect(panel.text()).toContain('Tool catalogue')
    expect(panel.text()).toContain('chapter-validator')
    expect(panel.text()).toContain('2 pipelines')
    expect(panel.text()).not.toContain('No documents.')

    await wrapper.get('[data-testid="sidebar-tools-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['tools']])
  })

  it('renders live filter rows in the registry panel', async () => {
    const wrapper = mountSidebar({ panel: 'filters' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-filters-panel"]')
    expect(panel.text()).toContain('Catalogue of filter:// names')
    expect(panel.text()).toContain('filter://long-enough')
    expect(panel.text()).toContain('code')
  })

  it('loads fresh rows after switching registry kinds on one mounted Sidebar', async () => {
    const wrapper = mountSidebar({ panel: 'tools' })
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-tools-panel-list"]').text()).toContain(
      'chapter-validator',
    )

    await wrapper.setProps({ panel: 'waypoints', activeView: 'waypoints' })
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-waypoints-panel-list"]').text()).toContain('jsonl:')
    expect(wrapper.find('[data-testid="sidebar-tools-panel-list"]').exists()).toBe(false)

    await wrapper.setProps({ panel: 'filters', activeView: 'filters' })
    await flushPromises()
    const filterList = wrapper.get('[data-testid="sidebar-filters-panel-list"]').text()
    expect(filterList).toContain('filter://long-enough')
    expect(filterList).not.toContain('jsonl:')
    expect(wrapper.find('[data-testid="sidebar-waypoints-panel-list"]').exists()).toBe(false)
  })

  it('renders live secret backends and key names in the vault panel', async () => {
    const wrapper = mountSidebar({ panel: 'vault' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-vault-panel"]')
    expect(panel.text()).toContain('Read-only secret inventory')
    expect(panel.text()).toContain('secrets: Encrypted secrets store')
    expect(panel.text()).toContain('secrets:openrouter')
  })

  it('renders live waypoint rows and opens the screen', async () => {
    const wrapper = mountSidebar({ panel: 'waypoints' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-waypoints-panel"]')
    expect(panel.text()).toContain('Every URI scheme registered')
    expect(panel.text()).toContain('jsonl:')
    expect(panel.text()).toContain('WT001')

    await wrapper.get('[data-testid="sidebar-waypoints-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['waypoints']])
  })

  it('renders the skill version, drift and install command, then opens the screen', async () => {
    const wrapper = mountSidebar({ panel: 'skill' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-skill-panel"]')
    expect(panel.text()).toContain('Skill source')
    expect(panel.text()).toContain('docs/SKILL.md')
    expect(panel.text()).toContain('v1.58.0')
    expect(panel.text()).toContain('in sync')
    expect(panel.text()).toContain('mt skill --install --target agents')

    await wrapper.get('[data-testid="sidebar-skill-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['skill']])
  })

  it('renders MCP transports, tools, resources and prompts, then opens the screen', async () => {
    const wrapper = mountSidebar({ panel: 'mcp' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-mcp-panel"]')
    expect(panel.text()).toContain('MCP transports')
    expect(panel.text()).toContain('stdio · mt mcp')
    expect(panel.text()).toContain('run_pipeline')
    expect(panel.text()).toContain('mt://runs')
    expect(panel.text()).toContain('summarize-run')

    await wrapper.get('[data-testid="sidebar-mcp-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['mcp']])
  })

  it('renders the generated annotation registry with kind counts', async () => {
    const wrapper = mountSidebar({ panel: 'annotations' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-annotations-panel"]')
    expect(listAnnotationsMock).toHaveBeenCalledTimes(1)
    expect(panel.text()).toContain('Generated registry')
    expect(wrapper.get('[data-testid="sidebar-annotations-panel-counts"]').text()).toBe(
      'Tools 1 · Waypoints 1 · Filters 1',
    )
    expect(panel.text()).toContain('chapter-validator')
    expect(panel.text()).toContain('jsonl')
    expect(panel.text()).toContain('long-enough')
    expect(panel.text()).not.toContain('word-counter')

    await wrapper.get('[data-testid="sidebar-annotations-open"]').trigger('click')
    expect(wrapper.emitted('open-screen')).toEqual([['annotations']])
  })

  it('places the Lab rail entry before Tools, right after a separator', () => {
    const wrapper = mountSidebar()
    const children = Array.from(wrapper.get('[data-testid="sidebar-rail"]').element.children)
    const labIndex = children.findIndex((el) => el.getAttribute('data-testid') === 'sidebar-lab')
    const toolsIndex = children.findIndex(
      (el) => el.getAttribute('data-testid') === 'sidebar-tools',
    )
    expect(labIndex).toBeGreaterThan(-1)
    expect(labIndex).toBeLessThan(toolsIndex)
    expect(children[labIndex - 1]?.getAttribute('role')).toBe('separator')
    expect(wrapper.find('[data-testid="sidebar-lab"] svg').exists()).toBe(true)
  })

  it('renders the Lab panel with a live tool search', async () => {
    const wrapper = mountSidebar({ panel: 'lab' })
    await flushPromises()
    const panel = wrapper.get('[data-testid="sidebar-lab-panel"]')
    expect(panel.text()).toContain('Tool arena')
    expect(wrapper.get('[data-testid="sidebar-lab-tool-search"]').attributes('aria-label')).toBe(
      'Find a tool',
    )
    expect(wrapper.find('[data-testid="lab-tool-search"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="lab-tool-list"]').exists()).toBe(false)
    expect(panel.text()).toContain('word-counter')
    expect(panel.text()).not.toContain('T412')
    expect(panel.text()).not.toContain('No documents.')

    await wrapper.get('[data-testid="sidebar-lab-tool-search"]').setValue('counter')
    const list = wrapper.get('[data-testid="sidebar-lab-tool-list"]')
    expect(list.text()).toContain('word-counter')
    expect(list.text()).not.toContain('chapter-validator')
  })
})
