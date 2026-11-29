import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_THEME,
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  applyTheme,
  isTheme,
  readTheme,
} from './theme'

const SRC_DIR = join(process.cwd(), 'src')

function walk(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) files.push(...walk(path))
    else files.push(path)
  }
  return files
}

afterEach(() => {
  vi.restoreAllMocks()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
  localStorage.clear()
})

describe('theme', () => {
  it('defaults to light', () => {
    expect(readTheme()).toBe(DEFAULT_THEME)
  })

  it('applies dark to the document root and persists it', () => {
    applyTheme('dark')

    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(readTheme()).toBe('dark')
  })

  it('applies light over a stored dark choice', () => {
    applyTheme('dark')
    applyTheme('light')

    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(readTheme()).toBe('light')
  })

  it('reads the theme applied at first paint when nothing is stored', () => {
    document.documentElement.dataset.theme = 'dark'

    expect(readTheme()).toBe('dark')
  })

  it('ignores an unknown stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia')

    expect(readTheme()).toBe(DEFAULT_THEME)
  })

  it('survives a storage write failure', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    expect(() => applyTheme('dark')).not.toThrow()
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe('dark')
  })

  it('survives a storage read failure', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    document.documentElement.dataset.theme = 'dark'

    expect(readTheme()).toBe('dark')
  })

  it('accepts only light and dark', () => {
    expect(isTheme('light')).toBe(true)
    expect(isTheme('dark')).toBe(true)
    expect(isTheme('auto')).toBe(false)
    expect(isTheme(null)).toBe(false)
  })
})

describe('colour contract', () => {
  it('uses no Tailwind dark variant in component sources', () => {
    // Built at runtime so this scanner does not match its own text.
    const darkVariant = ['dark', ':'].join('')
    const offenders = walk(SRC_DIR)
      .filter((file) => /\.(vue|ts|css)$/.test(file))
      .filter((file) => readFileSync(file, 'utf8').includes(darkVariant))

    expect(offenders).toEqual([])
  })
})
