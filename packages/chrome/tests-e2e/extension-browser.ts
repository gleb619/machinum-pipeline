import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContext } from 'playwright-core'

/**
 * Loads the unpacked extension into a real Chrome for the e2e.
 *
 * `--load-extension` is ignored by current Google Chrome (the extension never installs and
 * `chrome-extension://…` answers `ERR_BLOCKED_BY_CLIENT`), so the harness starts Chrome with
 * a loopback CDP port, connects over CDP and installs the directory with
 * `Extensions.loadUnpacked`. Headless `new` mode is enough: service worker, popup page and
 * content scripts all run there.
 */

export interface ExtensionSession {
  context: BrowserContext
  extensionId: string
  close(): Promise<void>
}

const TIMEOUT_MS = 30_000

function chromeCandidates(): string[] {
  const configured = process.env.MT_CHROME_PATH?.trim()
  if (configured) return [configured]
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
}

/** Chrome executable, or the reason there is none. */
export function findChrome(): { path: string } | { reason: string } {
  const path = chromeCandidates().find((candidate) => existsSync(candidate))
  if (path) return { path }
  const configured = process.env.MT_CHROME_PATH?.trim()
  return {
    reason: configured
      ? `MT_CHROME_PATH points at ${configured}, which does not exist`
      : `no Chrome/Chromium found (checked ${chromeCandidates().join(', ')}); set MT_CHROME_PATH`,
  }
}

function loadPlaywright(): typeof import('playwright-core') | undefined {
  try {
    return createRequire(import.meta.url)('playwright-core') as typeof import('playwright-core')
  } catch {
    return undefined
  }
}

/** What the e2e needs but cannot find — reported loudly, never a silent skip. */
export function missingRequirements(extensionDir: string): string[] {
  const chrome = findChrome()
  const reasons: string[] = []
  if ('reason' in chrome) reasons.push(chrome.reason)
  if (!loadPlaywright()) reasons.push('playwright-core is not resolvable from packages/chrome')
  if (!existsSync(join(extensionDir, 'manifest.json'))) {
    reasons.push(
      `${extensionDir} has no manifest.json — run \`pnpm --filter @mt/chrome-extension build\` first`,
    )
  }
  return reasons
}

async function waitForPort(profileDir: string): Promise<number> {
  const file = join(profileDir, 'DevToolsActivePort')
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const first = existsSync(file) ? readFileSync(file, 'utf-8').split('\n')[0] : undefined
    const port = Number.parseInt(first ?? '', 10)
    if (Number.isInteger(port) && port > 0) return port
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`chrome e2e: Chrome did not write DevToolsActivePort within ${TIMEOUT_MS} ms`)
}

/** Start Chrome, connect over CDP and install `extensionDir` as an unpacked extension. */
export async function launchExtension(extensionDir: string): Promise<ExtensionSession> {
  const chrome = findChrome()
  if ('reason' in chrome) throw new Error(`chrome e2e: ${chrome.reason}`)
  const playwright = loadPlaywright()
  if (!playwright)
    throw new Error('chrome e2e: playwright-core is not resolvable from packages/chrome')

  const profileDir = join(tmpdir(), `mt-chrome-e2e-${process.pid}`)
  rmSync(profileDir, { recursive: true, force: true })
  const child = spawn(
    chrome.path,
    [
      `--user-data-dir=${profileDir}`,
      '--remote-debugging-port=0',
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
    ],
    { stdio: 'ignore' },
  )

  const port = await waitForPort(profileDir).catch((error: unknown) => {
    child.kill('SIGTERM')
    throw error
  })
  const browser = await playwright.chromium
    .connectOverCDP(`http://127.0.0.1:${port}`, { timeout: TIMEOUT_MS })
    .catch(() => undefined)
  if (!browser) {
    child.kill('SIGTERM')
    throw new Error(`chrome e2e: could not reach the Chrome CDP endpoint on 127.0.0.1:${port}`)
  }

  try {
    const context = browser.contexts()[0] ?? (await browser.newContext())
    const cdp = await browser.newBrowserCDPSession()
    // `path` is the parameter Chrome accepts; `sourceDirectory` fails as invalid.
    const loaded = (await cdp.send('Extensions.loadUnpacked', { path: extensionDir })) as {
      id: string
    }
    return {
      context,
      extensionId: loaded.id,
      close: async () => {
        await browser.close().catch(() => undefined)
        if (child.exitCode === null) child.kill('SIGTERM')
        rmSync(profileDir, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await browser.close().catch(() => undefined)
    child.kill('SIGTERM')
    rmSync(profileDir, { recursive: true, force: true })
    throw error
  }
}
