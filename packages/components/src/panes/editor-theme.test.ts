import { afterEach, describe, expect, it, vi } from 'vitest'
import { THEME_ATTRIBUTE, documentTheme, editorTheme, observeDocumentTheme } from './editor-theme'

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
})

describe('editorTheme', () => {
  it('maps the light document theme, including a missing value, to vs', () => {
    expect(editorTheme(undefined)).toBe('vs')
    expect(editorTheme(null)).toBe('vs')
    expect(editorTheme('light')).toBe('vs')
    expect(editorTheme('')).toBe('vs')
  })

  it('maps dark to vs-dark', () => {
    expect(editorTheme('dark')).toBe('vs-dark')
    expect(editorTheme('DARK')).toBe('vs-dark')
  })
})

describe('documentTheme', () => {
  it('reads html[data-theme]', () => {
    document.documentElement.dataset.theme = 'dark'
    expect(documentTheme()).toBe('dark')
  })

  it('returns null when the attribute is absent', () => {
    expect(documentTheme()).toBeNull()
    expect(documentTheme(null)).toBeNull()
  })
})

describe('observeDocumentTheme', () => {
  it('reports the mapped theme when html[data-theme] changes', async () => {
    const seen: string[] = []
    const disconnect = observeDocumentTheme((theme) => seen.push(theme))

    document.documentElement.dataset.theme = 'dark'
    await vi.waitFor(() => expect(seen).toEqual(['vs-dark']))

    document.documentElement.dataset.theme = 'light'
    await vi.waitFor(() => expect(seen).toEqual(['vs-dark', 'vs']))

    disconnect()
    document.documentElement.dataset.theme = 'dark'
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual(['vs-dark', 'vs'])
  })

  it('does not report unrelated attribute changes', async () => {
    const seen: string[] = []
    const disconnect = observeDocumentTheme((theme) => seen.push(theme))

    document.documentElement.setAttribute('lang', 'en')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toEqual([])

    disconnect()
  })
})
