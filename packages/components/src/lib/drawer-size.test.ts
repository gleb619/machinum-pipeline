import { beforeEach, describe, expect, it } from 'vitest'
import {
  DRAWER_SIZE_ORDER,
  DRAWER_WIDTH_CLASS,
  drawerSizeLabel,
  isDrawerSize,
  nextDrawerSize,
  readDrawerSize,
  useDrawerSize,
  writeDrawerSize,
} from './drawer-size'

beforeEach(() => {
  localStorage.clear()
})

describe('drawer-size', () => {
  it('cycles sm → md → xl → sm', () => {
    expect(DRAWER_SIZE_ORDER).toEqual(['sm', 'md', 'xl'])
    expect(nextDrawerSize('sm')).toBe('md')
    expect(nextDrawerSize('md')).toBe('xl')
    expect(nextDrawerSize('xl')).toBe('sm')
  })

  it('renders short labels', () => {
    expect(drawerSizeLabel('sm')).toBe('S')
    expect(drawerSizeLabel('md')).toBe('M')
    expect(drawerSizeLabel('xl')).toBe('XL')
  })

  it('guards the size union', () => {
    expect(isDrawerSize('sm')).toBe(true)
    expect(isDrawerSize('xl')).toBe(true)
    expect(isDrawerSize('lg')).toBe(false)
    expect(isDrawerSize(null)).toBe(false)
  })

  it('maps widths, with xl as half the viewport', () => {
    expect(DRAWER_WIDTH_CLASS.sm).toContain('w-[360px]')
    expect(DRAWER_WIDTH_CLASS.md).toContain('w-[480px]')
    expect(DRAWER_WIDTH_CLASS.xl).toContain('w-1/2')
    for (const value of Object.values(DRAWER_WIDTH_CLASS)) {
      expect(value).toContain('max-w-[94vw]')
    }
  })

  it('persists per drawer kind and falls back for unknown values', () => {
    expect(readDrawerSize('history')).toBe('md')
    writeDrawerSize('history', 'xl')
    expect(readDrawerSize('history')).toBe('xl')
    expect(readDrawerSize('history', 'sm')).toBe('xl')
    expect(readDrawerSize('agent-chat', 'sm')).toBe('sm')

    localStorage.setItem('mt-drawer-size:inspect', 'huge')
    expect(readDrawerSize('inspect')).toBe('md')
  })

  it('exposes a reactive composable with cycle and setSize', () => {
    const drawer = useDrawerSize('run-inspect')
    expect(drawer.size.value).toBe('md')
    expect(drawer.widthClass.value).toBe(DRAWER_WIDTH_CLASS.md)
    expect(drawer.label.value).toBe('M')

    expect(drawer.cycle()).toBe('xl')
    expect(drawer.size.value).toBe('xl')
    expect(drawer.widthClass.value).toContain('w-1/2')
    expect(readDrawerSize('run-inspect')).toBe('xl')

    drawer.setSize('sm')
    expect(drawer.size.value).toBe('sm')
    expect(drawer.label.value).toBe('S')
    expect(readDrawerSize('run-inspect')).toBe('sm')
  })

  it('honours an explicit fallback', () => {
    const drawer = useDrawerSize('custom', 'xl')
    expect(drawer.size.value).toBe('xl')
  })
})
