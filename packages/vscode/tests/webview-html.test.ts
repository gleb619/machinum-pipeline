import { describe, expect, it } from 'vitest'
import {
  escapeAttribute,
  renderGraphWebviewHtml,
  renderMissingBundleHtml,
} from '../src/webview-html'

const ASSETS = {
  scriptUri: 'vscode-webview://host/media/webview.js',
  styleUri: 'vscode-webview://host/media/webview.css',
  cspSource: 'vscode-webview://host',
  nonce: 'abc123',
  declared: 'pipelines/basic.ts',
}

describe('renderGraphWebviewHtml', () => {
  it('loads only local resources under a nonce CSP', () => {
    const html = renderGraphWebviewHtml(ASSETS)

    expect(html).toContain("default-src 'none'")
    expect(html).toContain("script-src 'nonce-abc123'")
    expect(html).toContain('href="vscode-webview://host/media/webview.css"')
    expect(html).not.toMatch(/https?:\/\//)
  })

  it('opens the shared bundle in graph mode for the declared pipeline', () => {
    const html = renderGraphWebviewHtml(ASSETS)

    expect(html).toContain('data-view="graph"')
    expect(html).toContain('data-declared="pipelines/basic.ts"')
    expect(html).toContain('type="module"')
  })

  it('marks the script tag with the same nonce as the policy', () => {
    const html = renderGraphWebviewHtml(ASSETS)
    expect(html).toContain('<script type="module" nonce="abc123"')
  })
})

describe('renderMissingBundleHtml', () => {
  it('tells the user how to build the webview bundle', () => {
    expect(renderMissingBundleHtml()).toContain('pnpm --filter=mt-vscode build:webview')
  })
})

describe('escapeAttribute', () => {
  it('escapes the characters that would break an attribute or a CSP header', () => {
    expect(escapeAttribute('<a href="x">&')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;')
  })
})
