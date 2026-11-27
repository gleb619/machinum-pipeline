import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ScriptSummary, listScripts } from '../lib/scripts-api'
import ScriptsView from './ScriptsView.vue'

vi.mock('../lib/scripts-api', () => ({ listScripts: vi.fn() }))

const listScriptsMock = vi.mocked(listScripts)

function script(name: string, command: string): ScriptSummary {
  return { name, command }
}

beforeEach(() => {
  listScriptsMock.mockResolvedValue([])
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('ScriptsView', () => {
  it('renders one row per script with the command as secondary text', async () => {
    listScriptsMock.mockResolvedValue([script('build', 'tsc -p .'), script('test', 'vitest run')])
    const wrapper = mount(ScriptsView)
    await flushPromises()

    const rows = wrapper.get('[data-testid="scripts-list"]').findAll('li')
    expect(rows).toHaveLength(2)
    expect(wrapper.get('[data-testid="script-row-build"]').text()).toContain('build')
    expect(wrapper.get('[data-testid="script-row-build"]').text()).toContain('tsc -p .')
    expect(wrapper.get('[data-testid="script-row-test"]').text()).toContain('vitest run')
    wrapper.unmount()
  })

  it('filters case-insensitively over name and command, then shows the empty state', async () => {
    listScriptsMock.mockResolvedValue([script('build', 'tsc -p .'), script('test', 'vitest run')])
    const wrapper = mount(ScriptsView)
    await flushPromises()

    const filter = wrapper.get('[data-testid="scripts-filter"]')
    await filter.setValue('BUILD')
    expect(wrapper.findAll('li')).toHaveLength(1)

    await filter.setValue('vitest')
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.find('[data-testid="script-row-test"]').exists()).toBe(true)

    await filter.setValue('nothing-here')
    expect(wrapper.find('[data-testid="scripts-list"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="scripts-empty"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('emits run-script with the script name', async () => {
    listScriptsMock.mockResolvedValue([script('build', 'tsc -p .')])
    const wrapper = mount(ScriptsView)
    await flushPromises()

    await wrapper.get('[data-testid="script-run-build"]').trigger('click')
    expect(wrapper.emitted('run-script')).toEqual([[{ name: 'build' }]])
    wrapper.unmount()
  })

  it('shows the error and refetches from the reload button', async () => {
    listScriptsMock.mockRejectedValueOnce(new Error('HTTP 503'))
    const wrapper = mount(ScriptsView)
    await flushPromises()
    expect(wrapper.get('[data-testid="scripts-error"]').text()).toContain('HTTP 503')

    listScriptsMock.mockResolvedValue([script('build', 'tsc -p .')])
    await wrapper.get('[data-testid="scripts-reload"]').trigger('click')
    await flushPromises()

    expect(listScriptsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[data-testid="scripts-error"]').exists()).toBe(false)
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders the recent-runs strip and emits open-script-run', async () => {
    const wrapper = mount(ScriptsView, {
      props: {
        runs: [
          { id: 's1', name: 'build', status: 'done' },
          { id: 's2', name: 'test', status: 'running' },
        ],
      },
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="scripts-recent"]').findAll('button')).toHaveLength(2)
    await wrapper.get('[data-testid="script-run-open-s2"]').trigger('click')
    expect(wrapper.emitted('open-script-run')).toEqual([['s2']])
    wrapper.unmount()
  })

  it('hides the recent-runs strip without runs', async () => {
    const wrapper = mount(ScriptsView)
    await flushPromises()

    expect(wrapper.find('[data-testid="scripts-recent"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
