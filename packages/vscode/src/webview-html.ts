export interface GraphWebviewAssets {
  readonly scriptUri: string
  readonly styleUri: string
  readonly cspSource: string
  readonly nonce: string
  readonly declared: string
}

/** Graph-panel document: nonce CSP, local resources only, pane mounted from the shared bundle. */
export function renderGraphWebviewHtml(assets: GraphWebviewAssets): string {
  const csp = [
    "default-src 'none'",
    `img-src ${assets.cspSource} data:`,
    `font-src ${assets.cspSource}`,
    `style-src ${assets.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${assets.nonce}'`,
    `connect-src ${assets.cspSource}`,
  ].join('; ')
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">
<link rel="stylesheet" href="${escapeAttribute(assets.styleUri)}">
<style>html,body,#app{height:100%;margin:0;overflow:hidden}</style>
<title>Mt graph</title>
</head>
<body data-view="graph" data-declared="${escapeAttribute(assets.declared)}">
<div id="app"></div>
<script type="module" nonce="${escapeAttribute(assets.nonce)}" src="${escapeAttribute(assets.scriptUri)}"></script>
</body>
</html>`
}

/** Shown when the shared webview bundle has not been built or copied into `media/`. */
export function renderMissingBundleHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Mt graph</title></head>
<body style="font-family:var(--vscode-font-family);padding:1rem">
<p>The shared graph bundle is missing.</p>
<p>Run <code>pnpm --filter=mt-vscode build:webview</code>, then reopen the panel.</p>
</body>
</html>`
}

export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
