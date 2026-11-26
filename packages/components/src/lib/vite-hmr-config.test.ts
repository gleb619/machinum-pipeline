import { describe, expect, it } from 'vitest'

import { resolveHmrConfig, stripViteClientScript } from './vite-hmr-config'

describe('resolveHmrConfig', () => {
  it('keeps the Vite default when nothing is configured', () => {
    expect(resolveHmrConfig('serve', {})).toBeUndefined()
  })

  it('disables HMR with MT_UI_HMR=off', () => {
    expect(resolveHmrConfig('serve', { MT_UI_HMR: 'off' })).toBe(false)
    expect(resolveHmrConfig('serve', { MT_UI_HMR: 'OFF' })).toBe(false)
    expect(resolveHmrConfig('serve', { MT_UI_HMR: '0' })).toBe(false)
  })

  it('uses MT_UI_HMR_PATH alone (tunnel path prefix)', () => {
    expect(resolveHmrConfig('serve', { MT_UI_HMR_PATH: '/mt/' })).toEqual({ path: '/mt/' })
  })

  it('maps the public client port and protocol', () => {
    expect(
      resolveHmrConfig('serve', {
        MT_UI_HMR_CLIENT_PORT: '443',
        MT_UI_HMR_PROTOCOL: 'wss',
      }),
    ).toEqual({ clientPort: 443, protocol: 'wss' })
  })

  it('composes path with client port and protocol', () => {
    expect(
      resolveHmrConfig('serve', {
        MT_UI_HMR_PATH: '/mt/',
        MT_UI_HMR_CLIENT_PORT: '443',
        MT_UI_HMR_PROTOCOL: 'wss',
      }),
    ).toEqual({ path: '/mt/', clientPort: 443, protocol: 'wss' })
  })

  it('ignores every override for a build', () => {
    expect(
      resolveHmrConfig('build', {
        MT_UI_HMR: 'off',
        MT_UI_HMR_PATH: '/mt/',
        MT_UI_HMR_CLIENT_PORT: '443',
        MT_UI_HMR_PROTOCOL: 'wss',
      }),
    ).toBeUndefined()
  })

  it('rejects invalid values', () => {
    expect(() => resolveHmrConfig('serve', { MT_UI_HMR_CLIENT_PORT: 'nope' })).toThrow(
      /MT_UI_HMR_CLIENT_PORT/,
    )
    expect(() => resolveHmrConfig('serve', { MT_UI_HMR_PROTOCOL: 'https' })).toThrow(
      /MT_UI_HMR_PROTOCOL/,
    )
  })
})

describe('stripViteClientScript', () => {
  it('removes the injected client tag and keeps app scripts', () => {
    const html = [
      '<head>',
      '<script type="module" src="/@vite/client"></script>',
      '</head>',
      '<body><script type="module" src="/src/main.ts"></script></body>',
    ].join('\n')
    expect(stripViteClientScript(html)).toBe(
      ['<head>', '</head>', '<body><script type="module" src="/src/main.ts"></script></body>'].join(
        '\n',
      ),
    )
  })

  it('matches a prefixed client URL and leaves the html untouched otherwise', () => {
    expect(
      stripViteClientScript('<script type="module" src="/mt/@vite/client"></script>\n<p>ok</p>'),
    ).toBe('<p>ok</p>')
    expect(stripViteClientScript('<script src="/src/main.ts"></script>')).toBe(
      '<script src="/src/main.ts"></script>',
    )
  })
})
