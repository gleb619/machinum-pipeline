import { describe, expect, it } from 'vitest'
import { type TabLike, findTargetTab, isWebTab, resolveTargetTab } from '../src/tab-target.js'

interface Tab extends TabLike {
  id: number
}

const tab = (id: number, url: string, extra: Partial<Tab> = {}): Tab => ({ id, url, ...extra })

describe('isWebTab', () => {
  it('accepts http and https tabs', () => {
    expect(isWebTab(tab(1, 'http://127.0.0.1:8000/'))).toBe(true)
    expect(isWebTab(tab(2, 'https://example.com/chapter'))).toBe(true)
  })

  it('rejects browser and extension UI tabs and tabs without a url', () => {
    expect(isWebTab(tab(3, 'chrome-extension://abc/src/popup/popup.html'))).toBe(false)
    expect(isWebTab(tab(4, 'chrome://extensions/'))).toBe(false)
    expect(isWebTab(tab(5, 'about:blank'))).toBe(false)
    expect(isWebTab({})).toBe(false)
  })
})

describe('resolveTargetTab', () => {
  it('takes the active web tab', () => {
    const tabs = [tab(1, 'https://a.test/'), tab(2, 'https://b.test/', { active: true })]
    expect(resolveTargetTab(tabs)?.id).toBe(2)
  })

  it('skips the popup when it is the active tab (scrape must not read its own UI)', () => {
    const tabs = [
      tab(1, 'https://b.test/chapter', { lastAccessed: 10 }),
      tab(2, 'chrome-extension://abc/src/popup/popup.html', { active: true }),
    ]
    expect(resolveTargetTab(tabs)?.id).toBe(1)
  })

  it('falls back to the most recently used web tab when none is active', () => {
    const tabs = [
      tab(1, 'https://a.test/', { lastAccessed: 5 }),
      tab(2, 'https://b.test/', { lastAccessed: 9 }),
      tab(3, 'https://c.test/'),
    ]
    expect(resolveTargetTab(tabs)?.id).toBe(2)
  })

  it('returns undefined when there is no web tab', () => {
    expect(
      resolveTargetTab([tab(1, 'chrome://newtab/'), tab(2, 'chrome-extension://abc/x.html')]),
    ).toBeUndefined()
    expect(resolveTargetTab([])).toBeUndefined()
  })
})

describe('findTargetTab', () => {
  it('prefers the current window', async () => {
    const calls: Record<string, unknown>[] = []
    const query = async (info: Record<string, unknown>) => {
      calls.push(info)
      return info.currentWindow === true
        ? [tab(1, 'https://in-window.test/')]
        : [tab(9, 'https://other.test/')]
    }
    expect((await findTargetTab(query))?.id).toBe(1)
    expect(calls).toEqual([{ currentWindow: true }])
  })

  it('falls back to all windows when the current one has no web tab', async () => {
    const query = async (info: Record<string, unknown>) =>
      info.currentWindow === true ? [tab(1, 'chrome://newtab/')] : [tab(9, 'https://other.test/')]
    expect((await findTargetTab(query))?.id).toBe(9)
  })
})
