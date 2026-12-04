import { access } from 'node:fs/promises'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderGraphWebviewHtml } from '../src/webview-html'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

async function fileExists(relativePath: string): Promise<boolean> {
  try {
    await access(join(__dirname, relativePath))
    return true
  } catch {
    return false
  }
}

async function sourceFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(root, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return Promise.resolve(path.endsWith('.ts') ? [path] : [])
    }),
  )
  return nested.flat()
}

const WEBVIEW_ASSETS = {
  scriptUri: 'vscode-webview://host/media/webview.js',
  styleUri: 'vscode-webview://host/media/webview.css',
  cspSource: 'vscode-webview://host',
  nonce: 'arch-nonce',
  declared: 'pipelines/basic.ts',
}

describe('UC-44..46 - VSCode Extension (architectural)', () => {
  it('package.json exists', async () => {
    expect(await fileExists('../package.json')).toBe(true)
  })

  it('vitest.config.ts exists', async () => {
    expect(await fileExists('../vitest.config.ts')).toBe(true)
  })

  it('extension.ts exists', async () => {
    expect(await fileExists('../src/extension.ts')).toBe(true)
  })

  it('hover-provider.ts exists', async () => {
    expect(await fileExists('../src/hover-provider.ts')).toBe(true)
  })

  it('codelens-provider.ts exists', async () => {
    expect(await fileExists('../src/codelens-provider.ts')).toBe(true)
  })

  it('graph-panel.ts exists', async () => {
    expect(await fileExists('../src/graph-panel.ts')).toBe(true)
  })

  it('activity-views.ts exists', async () => {
    expect(await fileExists('../src/activity-views.ts')).toBe(true)
  })

  it('explain-model.ts exists', async () => {
    expect(await fileExists('../src/explain-model.ts')).toBe(true)
  })

  it('explain-command.ts exists', async () => {
    expect(await fileExists('../src/explain-command.ts')).toBe(true)
  })

  it('webview-html.ts exists', async () => {
    expect(await fileExists('../src/webview-html.ts')).toBe(true)
  })

  it('media/mt.svg exists', async () => {
    expect(await fileExists('../media/mt.svg')).toBe(true)
  })

  it('package.json has engines.vscode', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.engines?.vscode).toBeDefined()
  })

  it('package.json has activationEvents', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.activationEvents).toContain('onLanguage:typescript')
  })

  it('package.json activation includes workspaceContains', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.activationEvents).toContain('workspaceContains:mt.json')
  })

  it('package.json contributes jsonValidation', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.contributes?.jsonValidation).toBeDefined()
  })

  it('package.json main points to dist', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.main).toContain('./dist/')
  })

  it('extension.ts exports activate function', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('export function activate')
  })

  it('extension.ts exports deactivate function', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('export function deactivate')
  })

  it('extension.ts registers HoverProvider', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('registerHoverProvider')
  })

  it('extension.ts registers CodeLensProvider', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('registerCodeLensProvider')
  })

  it('extension.ts registers mt.runPipeline command', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('mt.runPipeline')
  })

  it('package.json contributes the activity bar views', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.contributes.viewsContainers.activitybar[0].id).toBe('mt')
    expect(pkg.contributes.views.mt.map((view: { id: string }) => view.id)).toEqual([
      'mt.pipelines',
      'mt.runs',
    ])
  })

  it('package.json contributes the graph commands', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    const commands = pkg.contributes.commands.map((entry: { command: string }) => entry.command)
    expect(commands).toContain('mt.showGraph')
    expect(commands).toContain('mt.refreshGraph')
  })

  it('package.json activates on both views and the graph command', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.activationEvents).toContain('onView:mt.pipelines')
    expect(pkg.activationEvents).toContain('onView:mt.runs')
    expect(pkg.activationEvents).toContain('onCommand:mt.showGraph')
  })

  it('package.json rejects untrusted workspaces', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.capabilities.untrustedWorkspaces.supported).toBe(false)
  })

  it('extension.ts gates the graph on save and active editor changes', async () => {
    const content = await readFile(join(__dirname, '../src/extension.ts'), 'utf-8')
    expect(content).toContain('onDidSaveTextDocument')
    expect(content).toContain('onDidChangeActiveTextEditor')
    expect(content).toContain('REFRESH_DELAY_MS = 500')
  })

  it('graph-panel.ts opens beside the editor with a nonce CSP and media root', async () => {
    const content = await readFile(join(__dirname, '../src/graph-panel.ts'), 'utf-8')
    expect(content).toContain('ViewColumn.Beside')
    expect(content).toContain("'media'")
    expect(content).toContain('renderGraphWebviewHtml')
  })

  it('graph-panel.ts reveals the step line natively', async () => {
    const content = await readFile(join(__dirname, '../src/graph-panel.ts'), 'utf-8')
    expect(content).toContain('showTextDocument')
    expect(content).toContain('revealRange')
  })

  it('codelens-provider.ts offers Show graph', async () => {
    const content = await readFile(join(__dirname, '../src/codelens-provider.ts'), 'utf-8')
    expect(content).toContain('Show graph')
    expect(content).toContain('mt.showGraph')
  })
})

describe('T273 - webview bundle packaging (architectural)', () => {
  it('the webview document carries a nonce CSP and loads no remote asset', () => {
    const html = renderGraphWebviewHtml(WEBVIEW_ASSETS)

    expect(html).toContain("script-src 'nonce-arch-nonce'")
    expect(html).toContain('nonce="arch-nonce"')
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/<script[^>]+src="(?!vscode-webview:)/)
  })

  it('src imports no @mt/* package at runtime', async () => {
    const files = await sourceFiles(join(__dirname, '../src'))
    const runtimeImport =
      /(?:^|\n)\s*(?:import|export)\b[^\n]*?['"]@mt\/|import\(\s*['"]@mt\/|require\(\s*['"]@mt\//
    const offenders: string[] = []
    for (const file of files) {
      if (runtimeImport.test(await readFile(file, 'utf-8'))) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })

  it('package.json declares no @mt/* dependency', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(deps.filter((name) => name.startsWith('@mt/'))).toEqual([])
  })

  it('vscode:prepublish copies the shared bundle into media before packaging', async () => {
    const raw = await readFile(join(__dirname, '../package.json'), 'utf-8')
    const pkg = JSON.parse(raw)
    expect(pkg.scripts['vscode:prepublish']).toContain('scripts/copy-webview.mjs')

    const copy = await readFile(join(__dirname, '../scripts/copy-webview.mjs'), 'utf-8')
    expect(copy).toContain("'..', 'components', 'dist-webview'")
    expect(copy).toContain("'webview.js'")
    expect(copy).toContain("'webview.css'")
  })

  it('.vscodeignore keeps media/ in the packaged extension', async () => {
    expect(await fileExists('../.vscodeignore')).toBe(true)
    const raw = await readFile(join(__dirname, '../.vscodeignore'), 'utf-8')
    const patterns = raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))
    const excludesEverything = patterns.some((line) => line === '*' || line === '**')
    const excludesMedia = patterns.some((line) => /^\/?media(\/|$)/.test(line))
    expect(excludesEverything).toBe(false)
    expect(excludesMedia).toBe(false)
  })
})
