import { basename } from 'node:path'
import * as vscode from 'vscode'
import { type RunStateView, parseRunState, runIcon } from './run-state'

const PIPELINE_GLOB = '**/pipelines/*.ts'
const EXCLUDE_GLOB = '**/{node_modules,dist,dist-webview,.git,.mt}/**'

export class PipelineTreeItem extends vscode.TreeItem {
  constructor(readonly uri: vscode.Uri) {
    super(basename(uri.fsPath), vscode.TreeItemCollapsibleState.None)
    this.resourceUri = uri
    this.description = vscode.workspace.asRelativePath(uri, false)
    this.tooltip = vscode.workspace.asRelativePath(uri, false)
    this.iconPath = new vscode.ThemeIcon('type-hierarchy')
    this.command = {
      command: 'mt.showGraph',
      title: 'Show graph',
      arguments: [{ file: uri.fsPath }],
    }
  }
}

export class PipelinesTreeProvider implements vscode.TreeDataProvider<PipelineTreeItem> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event

  refresh(): void {
    this.changed.fire()
  }

  async getChildren(): Promise<PipelineTreeItem[]> {
    const files = await vscode.workspace.findFiles(PIPELINE_GLOB, EXCLUDE_GLOB)
    return files
      .sort((left, right) => left.fsPath.localeCompare(right.fsPath))
      .map((uri) => new PipelineTreeItem(uri))
  }

  getTreeItem(item: PipelineTreeItem): vscode.TreeItem {
    return item
  }
}

export class RunTreeItem extends vscode.TreeItem {
  constructor(
    readonly state: RunStateView,
    readonly stateUri: vscode.Uri,
  ) {
    super(state.runId, vscode.TreeItemCollapsibleState.None)
    this.description = state.state ?? ''
    this.tooltip = [state.pipelineId, state.startedAt].filter(Boolean).join(' · ')
    this.iconPath = new vscode.ThemeIcon(runIcon(state.state))
    this.command = { command: 'vscode.open', title: 'Open run state', arguments: [stateUri] }
  }
}

export class RunsTreeProvider implements vscode.TreeDataProvider<RunTreeItem> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event

  refresh(): void {
    this.changed.fire()
  }

  async getChildren(): Promise<RunTreeItem[]> {
    const folders = vscode.workspace.workspaceFolders ?? []
    const items: RunTreeItem[] = []
    for (const folder of folders) {
      items.push(...(await this.readFolder(folder.uri)))
    }
    return items.sort((left, right) =>
      (right.state.startedAt ?? '').localeCompare(left.state.startedAt ?? ''),
    )
  }

  getTreeItem(item: RunTreeItem): vscode.TreeItem {
    return item
  }

  private async readFolder(folder: vscode.Uri): Promise<RunTreeItem[]> {
    const runsRoot = vscode.Uri.joinPath(folder, '.mt', 'runs')
    let entries: [string, vscode.FileType][]
    try {
      entries = await vscode.workspace.fs.readDirectory(runsRoot)
    } catch {
      return []
    }
    const items: RunTreeItem[] = []
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.Directory) continue
      const stateUri = vscode.Uri.joinPath(runsRoot, name, 'state.json')
      try {
        const bytes = await vscode.workspace.fs.readFile(stateUri)
        items.push(new RunTreeItem(parseRunState(bytes, name), stateUri))
      } catch {
        // A run without a readable state file is not a tree row.
      }
    }
    return items
  }
}

export class MtStatusBar {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100)

  constructor() {
    this.item.command = 'mt.showGraph'
    this.item.text = '$(type-hierarchy) mt'
    this.item.tooltip = 'Show the pipeline graph'
    this.item.show()
  }

  update(declared: string | null, stepCount: number | null): void {
    if (!declared) {
      this.item.text = '$(type-hierarchy) mt'
      this.item.tooltip = 'Show the pipeline graph'
      return
    }
    const steps = stepCount === null ? '' : ` · ${stepCount} steps`
    this.item.text = `$(type-hierarchy) ${basename(declared)}${steps}`
    this.item.tooltip = `${declared}${steps}`
  }

  dispose(): void {
    this.item.dispose()
  }
}
