import { randomBytes } from 'node:crypto'
import { basename, dirname, isAbsolute } from 'node:path'
import * as vscode from 'vscode'
import { runExplain } from './explain-command'
import { type PipelineExplanationView, toGraphResponse } from './explain-model'
import { renderGraphWebviewHtml, renderMissingBundleHtml } from './webview-html'

export interface GraphPanelOptions {
  readonly context: vscode.ExtensionContext
  readonly declared: string
  readonly explain?: (declared: string) => Promise<PipelineExplanationView>
  readonly onGraph?: (declared: string, stepCount: number | null) => void
}

type WebviewMessage = { requestId?: unknown; kind?: unknown } & Record<string, unknown>

/** One `mt.graph` panel beside the editor, fed by `mt explain --json` (layout.md §11.2-11.3). */
export class GraphPanel {
  private static current: GraphPanel | undefined
  private readonly panel: vscode.WebviewPanel
  private readonly context: vscode.ExtensionContext
  private readonly explain: (declared: string) => Promise<PipelineExplanationView>
  private readonly onGraph?: (declared: string, stepCount: number | null) => void
  private readonly state = new Map<string, unknown>()
  private declared: string
  private readonly disposables: vscode.Disposable[] = []

  static async show(options: GraphPanelOptions): Promise<GraphPanel> {
    const existing = GraphPanel.current
    if (existing) {
      existing.setDeclared(options.declared)
      existing.panel.reveal(vscode.ViewColumn.Beside)
      return existing
    }
    const panel = new GraphPanel(options)
    await panel.load()
    GraphPanel.current = panel
    return panel
  }

  static get active(): GraphPanel | undefined {
    return GraphPanel.current
  }

  private constructor(options: GraphPanelOptions) {
    this.context = options.context
    this.declared = options.declared
    this.explain = options.explain ?? ((declared) => this.runExplain(declared))
    this.onGraph = options.onGraph
    this.panel = vscode.window.createWebviewPanel(
      'mt.graph',
      panelTitle(options.declared),
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: false,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
      },
    )
    this.panel.onDidDispose(() => this.dispose(), undefined, this.disposables)
    this.panel.webview.onDidReceiveMessage(
      (message: WebviewMessage) => void this.onMessage(message),
      undefined,
      this.disposables,
    )
  }

  get declaredPath(): string {
    return this.declared
  }

  /** Point the open panel at another pipeline without remounting the webview. */
  setDeclared(declared: string): void {
    if (declared === this.declared) return
    this.declared = declared
    this.panel.title = panelTitle(declared)
    void this.panel.webview.postMessage({ kind: 'openGraph', declared })
  }

  /** Re-run `mt explain` through the mounted pane, keeping its viewport. */
  refresh(): void {
    void this.panel.webview.postMessage({ kind: 'refreshGraph' })
  }

  private async load(): Promise<void> {
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media')
    const script = vscode.Uri.joinPath(mediaRoot, 'webview.js')
    const style = vscode.Uri.joinPath(mediaRoot, 'webview.css')
    if (!(await exists(script)) || !(await exists(style))) {
      this.panel.webview.html = renderMissingBundleHtml()
      return
    }
    this.panel.webview.html = renderGraphWebviewHtml({
      scriptUri: this.panel.webview.asWebviewUri(script).toString(),
      styleUri: this.panel.webview.asWebviewUri(style).toString(),
      cspSource: this.panel.webview.cspSource,
      nonce: randomBytes(16).toString('base64'),
      declared: this.declared,
    })
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    if (typeof message !== 'object' || message === null) return
    if (typeof message.requestId !== 'number' || typeof message.kind !== 'string') return
    const requestId = message.requestId
    try {
      const value = await this.handle(message)
      await this.panel.webview.postMessage({ requestId, ok: true, value })
    } catch (error) {
      await this.panel.webview.postMessage({ requestId, ok: false, error: errorText(error) })
    }
  }

  private async handle(message: WebviewMessage): Promise<unknown> {
    switch (message.kind) {
      case 'getGraph':
        return this.getGraph(
          typeof message.declared === 'string' ? message.declared : this.declared,
        )
      case 'getSource':
        return this.getSource(
          typeof message.declared === 'string' ? message.declared : this.declared,
        )
      case 'listPipelines':
        return []
      case 'listRuns':
        return null
      case 'revealLine':
        await this.revealLine(String(message.file ?? this.declared), Number(message.line ?? 1))
        return undefined
      case 'notify':
        void vscode.window.showInformationMessage(String(message.message ?? ''))
        return undefined
      case 'getState':
        return this.state.get(String(message.key))
      case 'setState':
        this.state.set(String(message.key), message.value)
        return undefined
      case 'subscribeEvents':
      case 'unsubscribeEvents':
      case 'retryEvents':
      case 'pauseRun':
      case 'resumeRun':
      case 'stopRun':
        return undefined
      case 'startRun':
        throw new Error('Run controls need `mt serve`; use the Run code lens instead')
      default:
        throw new Error(`Unsupported webview request: ${String(message.kind)}`)
    }
  }

  private async getGraph(declared: string): Promise<unknown> {
    if (!vscode.workspace.isTrusted) {
      throw new Error('Workspace trust is required to run `mt explain`')
    }
    const explanation = await this.explain(declared)
    const response = toGraphResponse(declared, explanation)
    this.onGraph?.(declared, response.pipelines[0]?.nodes.length ?? null)
    return response
  }

  private async getSource(declared: string): Promise<unknown> {
    const uri = this.resolveFile(declared)
    const bytes = await vscode.workspace.fs.readFile(uri)
    return { declared, path: uri.fsPath, text: new TextDecoder().decode(bytes) }
  }

  private async revealLine(file: string, line: number): Promise<void> {
    const uri = this.resolveFile(file)
    const document = await vscode.workspace.openTextDocument(uri)
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: vscode.ViewColumn.One,
      preserveFocus: true,
      preview: false,
    })
    const position = new vscode.Position(Math.max(0, line - 1), 0)
    editor.selection = new vscode.Selection(position, position)
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter)
  }

  private async runExplain(declared: string): Promise<PipelineExplanationView> {
    const uri = this.resolveFile(declared)
    const folder = vscode.workspace.getWorkspaceFolder(uri)
    return runExplain({
      cliPath: vscode.workspace.getConfiguration('mt').get<string>('cliPath', 'mt'),
      cwd: folder?.uri.fsPath ?? dirname(uri.fsPath),
      pipelineFile: uri.fsPath,
    })
  }

  private resolveFile(file: string): vscode.Uri {
    if (isAbsolute(file)) return vscode.Uri.file(file)
    const folder = vscode.workspace.workspaceFolders?.[0]
    if (!folder) return vscode.Uri.file(file)
    return vscode.Uri.joinPath(folder.uri, file)
  }

  private dispose(): void {
    if (GraphPanel.current === this) GraphPanel.current = undefined
    for (const disposable of this.disposables.splice(0)) disposable.dispose()
  }
}

function panelTitle(declared: string): string {
  return `Mt graph — ${basename(declared)}`
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri)
    return true
  } catch {
    return false
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
