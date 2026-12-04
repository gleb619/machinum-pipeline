import { relative, sep } from 'node:path'
import * as vscode from 'vscode'
import { MtStatusBar, PipelinesTreeProvider, RunsTreeProvider } from './activity-views'
import { CodeLensProvider } from './codelens-provider'
import { GraphPanel } from './graph-panel'
import { HoverProvider } from './hover-provider'

const REFRESH_DELAY_MS = 500

export function activate(context: vscode.ExtensionContext): void {
  const status = new MtStatusBar()
  const pipelines = new PipelinesTreeProvider()
  const runs = new RunsTreeProvider()
  let refreshTimer: NodeJS.Timeout | undefined

  const scheduleRefresh = (): void => {
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      GraphPanel.active?.refresh()
    }, REFRESH_DELAY_MS)
  }

  const showGraph = async (target?: unknown): Promise<void> => {
    const uri = fileFrom(target) ?? vscode.window.activeTextEditor?.document.uri
    if (!uri) {
      void vscode.window.showWarningMessage('Mt: open a pipeline file first')
      return
    }
    const declared = declaredPath(uri)
    status.update(declared, null)
    await GraphPanel.show({
      context,
      declared,
      onGraph: (file, stepCount) => {
        status.update(file, stepCount)
        pipelines.refresh()
      },
    })
  }

  context.subscriptions.push(
    status,
    vscode.languages.registerHoverProvider({ language: 'typescript' }, new HoverProvider()),
    vscode.languages.registerCodeLensProvider(
      { pattern: '**/pipelines/*.ts' },
      new CodeLensProvider(),
    ),
    vscode.window.registerTreeDataProvider('mt.pipelines', pipelines),
    vscode.window.registerTreeDataProvider('mt.runs', runs),
    vscode.commands.registerCommand('mt.showGraph', showGraph),
    vscode.commands.registerCommand('mt.refreshGraph', () => GraphPanel.active?.refresh()),
    vscode.commands.registerCommand('mt.refreshPipelines', () => {
      pipelines.refresh()
      runs.refresh()
    }),
    vscode.commands.registerCommand('mt.runPipeline', async (args?: { file?: string }) => {
      const filePath = args?.file
      if (!filePath) {
        void vscode.window.showErrorMessage('No file path provided')
        return
      }
      const terminal = vscode.window.createTerminal('Mt Pipeline')
      terminal.sendText(`npx mt run "${filePath}"`)
      terminal.show()
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (!isPipelineDocument(document)) return
      pipelines.refresh()
      scheduleRefresh()
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor || !isPipelineDocument(editor.document)) return
      const declared = declaredPath(editor.document.uri)
      status.update(declared, null)
      GraphPanel.active?.setDeclared(declared)
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      pipelines.refresh()
      runs.refresh()
    }),
  )

  context.subscriptions.push({
    dispose: () => {
      if (refreshTimer) clearTimeout(refreshTimer)
    },
  })
}

export function deactivate(): void {
  // Registrations live in `context.subscriptions` and are disposed by VS Code.
}

export function isPipelineDocument(document: vscode.TextDocument): boolean {
  if (document.uri.scheme !== 'file' || !document.uri.fsPath.endsWith('.ts')) return false
  if (document.uri.fsPath.split(sep).includes('pipelines')) return true
  return document.getText().includes('definePipeline(')
}

export function declaredPath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri)
  if (!folder) return uri.fsPath
  return relative(folder.uri.fsPath, uri.fsPath).split(sep).join('/')
}

function fileFrom(target: unknown): vscode.Uri | undefined {
  if (target instanceof vscode.Uri) return target
  if (typeof target === 'string') return vscode.Uri.file(target)
  if (typeof target === 'object' && target !== null && 'file' in target) {
    const file = (target as { file?: unknown }).file
    if (typeof file === 'string') return vscode.Uri.file(file)
  }
  return undefined
}
