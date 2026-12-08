import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT } from '../lib/contract'
import { type SkillSurface, fetchSkillSurface } from '../lib/skill-api'
import SkillView from './SkillView.vue'

vi.mock('../lib/skill-api', () => ({ fetchSkillSurface: vi.fn() }))

const fetchSkillMock = vi.mocked(fetchSkillSurface)

const TEXT_BODY = '# mt\n\n## Install\n\nRun `mt skill`.'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve = (_value: T): void => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function surface(overrides: Partial<SkillSurface> = {}): SkillSurface {
  return {
    schemaVersion: 1,
    source: 'docs/SKILL.md',
    sourceKind: 'doc',
    available: true,
    version: '1.58.0',
    text: TEXT_BODY,
    hash: 'a'.repeat(64),
    bytes: 2048,
    drift: { status: 'ok', detail: 'docs/SKILL.md matches the copy `mt skill` prints.' },
    installTargets: [
      { name: 'agents', dir: '.agent/skills/mt', command: 'mt skill --install --target agents' },
      { name: 'claude', dir: '.claude/skills/mt', command: 'mt skill --install --target claude' },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  fetchSkillMock.mockResolvedValue(surface())
})

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('SkillView', () => {
  it('shows the loading string', () => {
    fetchSkillMock.mockReturnValue(new Promise<SkillSurface>(() => {}))
    const wrapper = mount(SkillView)
    expect(wrapper.get('[data-testid="skill-loading"]').text()).toContain(TEXT.loadingSkill)
    wrapper.unmount()
  })

  it('shows the error with a Retry link that refetches', async () => {
    fetchSkillMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(SkillView)
    await flushPromises()
    expect(wrapper.get('[data-testid="skill-error"]').text()).toContain('HTTP 503')

    await wrapper.get('[data-testid="skill-retry"]').trigger('click')
    await flushPromises()
    expect(fetchSkillMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="skill-status"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the error state instead of a blank panel for a malformed payload', async () => {
    fetchSkillMock.mockRejectedValue(new Error('Unsupported skill schema version: 7'))
    const wrapper = mount(SkillView)
    await flushPromises()

    expect(wrapper.get('[data-testid="skill-error"]').text()).toContain(
      'Unsupported skill schema version: 7',
    )
    expect(wrapper.find('[data-testid="skill-status"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a response that arrives after a newer load', async () => {
    const wrapper = mount(SkillView)
    await flushPromises()
    const first = deferred<SkillSurface>()
    const second = deferred<SkillSurface>()
    fetchSkillMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const handle = wrapper.vm as unknown as { load: () => Promise<void> }

    void handle.load()
    void handle.load()
    second.resolve(surface({ source: 'docs/NEWER.md' }))
    await flushPromises()
    first.resolve(surface({ source: 'docs/STALE.md' }))
    await flushPromises()

    expect(wrapper.get('[data-testid="skill-status"]').text()).toContain('docs/NEWER.md')
    expect(wrapper.text()).not.toContain('docs/STALE.md')
    wrapper.unmount()
  })

  it('shows the version, hash, drift status and install targets', async () => {
    const wrapper = mount(SkillView)
    await flushPromises()

    const status = wrapper.get('[data-testid="skill-status"]').text()
    expect(status).toContain('docs/SKILL.md')
    expect(status).toContain('repository document')
    expect(status).toContain('v1.58.0')
    expect(status).toContain('2.0 KB')
    expect(status).toContain('sha256:aaaaaaaaaaaa')

    expect(wrapper.get('[data-testid="skill-drift"]').text()).toBe('in sync')
    expect(wrapper.get('[data-testid="skill-drift"]').classes()).toContain('text-green-700')
    expect(wrapper.get('[data-testid="skill-drift-detail"]').text()).toContain('matches')

    const target = wrapper.get('[data-testid="skill-target-claude"]')
    expect(target.text()).toContain('claude')
    expect(target.text()).toContain('.claude/skills/mt')
    expect(target.text()).toContain('mt skill --install --target claude')
    wrapper.unmount()
  })

  it('renders the skill markdown', async () => {
    const wrapper = mount(SkillView)
    await flushPromises()

    const markdown = wrapper.get('[data-testid="skill-md"]')
    expect(markdown.get('h1').text()).toBe('mt')
    expect(markdown.get('h2').text()).toBe('Install')
    expect(markdown.get('code').text()).toBe('mt skill')
    wrapper.unmount()
  })

  it('flags drift in red', async () => {
    fetchSkillMock.mockResolvedValue(
      surface({
        drift: { status: 'drift', detail: 'docs/SKILL.md differs from the bundled copy.' },
      }),
    )
    const wrapper = mount(SkillView)
    await flushPromises()

    expect(wrapper.get('[data-testid="skill-drift"]').text()).toBe('drift')
    expect(wrapper.get('[data-testid="skill-drift"]').classes()).toContain('text-red-700')
    wrapper.unmount()
  })

  it('renders the status and install targets when the document is unavailable', async () => {
    fetchSkillMock.mockResolvedValue(
      surface({ available: false, text: '', hash: null, version: null }),
    )
    const wrapper = mount(SkillView)
    await flushPromises()

    expect(wrapper.get('[data-testid="skill-unavailable"]').text()).toContain(
      'The skill document is not available in this build.',
    )
    expect(wrapper.get('[data-testid="skill-status"]').text()).toContain('docs/SKILL.md')
    expect(wrapper.get('[data-testid="skill-target-claude"]').text()).toContain(
      'mt skill --install --target claude',
    )
    expect(wrapper.find('[data-testid="skill-md"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="skill-copy"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders and copies the bundled copy when the document is missing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const bundledSource = 'packages/cli/src/generated/skill-content.ts'
    fetchSkillMock.mockResolvedValue(
      surface({
        source: bundledSource,
        sourceKind: 'bundled',
        text: '# bundled mt',
        drift: { status: 'unknown', detail: 'Cannot compare: docs/SKILL.md is missing.' },
      }),
    )
    const wrapper = mount(SkillView)
    await flushPromises()

    expect(wrapper.get('[data-testid="skill-source-kind"]').text()).toBe('bundled copy')
    expect(wrapper.get('[data-testid="skill-md"]').text()).toContain('bundled mt')

    await wrapper.get('[data-testid="skill-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('# bundled mt')
    expect(wrapper.emitted('toast')).toEqual([[`Copied ${bundledSource}`]])
    wrapper.unmount()
  })

  it('copies an install command and reports it through the toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(SkillView)
    await flushPromises()

    await wrapper.get('[data-testid="skill-target-copy-claude"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('mt skill --install --target claude')
    expect(wrapper.emitted('toast')).toEqual([['Copied claude command']])
    wrapper.unmount()
  })

  it('copies the whole document and reports a clipboard rejection', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mount(SkillView)
    await flushPromises()

    await wrapper.get('[data-testid="skill-copy"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(TEXT_BODY)
    expect(wrapper.emitted('toast')).toEqual([['Copied docs/SKILL.md']])
    wrapper.unmount()

    writeText.mockRejectedValueOnce(new Error('denied'))
    const second = mount(SkillView)
    await flushPromises()
    await second.get('[data-testid="skill-copy"]').trigger('click')
    await flushPromises()
    expect(second.emitted('toast')).toEqual([['Clipboard unavailable']])
    second.unmount()
  })
})
