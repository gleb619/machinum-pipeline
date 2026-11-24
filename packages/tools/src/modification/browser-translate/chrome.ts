import { statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { PageServer, PlaywrightModule } from './types.js'

// Chrome discovery, the loopback page server and Playwright loading.

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function chromeCandidates(): string[] {
  const candidates: string[] = []

  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    )
    return candidates
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA
    const programFiles = process.env.PROGRAMFILES
    const programFilesX86 = process.env['PROGRAMFILES(X86)']
    if (localAppData) {
      candidates.push(join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    }
    if (programFiles) {
      candidates.push(join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    }
    if (programFilesX86) {
      candidates.push(join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    }
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    )
    return candidates
  }

  candidates.push(
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  )
  return candidates
}

export function browserError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('browser-translate:')) {
    return error instanceof Error ? error : new Error(message)
  }
  return new Error(`browser-translate: ${message}`)
}

export async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

export function isClosedBrowserError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /target (?:page, context or browser|page|context|browser) has been closed|browser has been closed/i.test(
    message,
  )
}

export async function startPageServer(html: string): Promise<PageServer> {
  const server = createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405)
      response.end('Method Not Allowed')
      return
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'close',
    })
    response.end(html)
  })

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  })

  const address: AddressInfo | string | null = server.address()
  if (!address || typeof address === 'string') {
    await closeServer(server)
    throw new Error('browser-translate: failed to bind the local page server')
  }

  return { server, url: `http://127.0.0.1:${address.port}/` }
}

export function loadPlaywright(): PlaywrightModule {
  const require = createRequire(import.meta.url)
  try {
    const loaded = require('playwright-core') as unknown as PlaywrightModule
    if (!loaded.chromium) {
      throw new Error('module has no chromium export')
    }
    return loaded
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `browser-translate: playwright-core is required (${reason}). Install it as a peer dependency.`,
    )
  }
}

/** Resolve the Chrome executable: explicit option, `MT_CHROME_PATH`, then common system paths. */
export function resolveChromePath(configured?: string): string {
  const configuredPath = configured?.trim()
  if (configuredPath) {
    if (isFile(configuredPath)) return configuredPath
    throw new Error(
      `browser-translate: Chrome executable not found at ${configuredPath} (chromePath)`,
    )
  }

  const envPath = process.env.MT_CHROME_PATH?.trim()
  if (envPath) {
    if (isFile(envPath)) return envPath
    throw new Error(`browser-translate: Chrome executable not found at ${envPath} (MT_CHROME_PATH)`)
  }

  const candidates = chromeCandidates()
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate
  }

  throw new Error(
    `browser-translate: Chrome executable not found. Set options.chromePath or MT_CHROME_PATH, or install Google Chrome/Chromium. Checked: ${candidates.join(', ')}`,
  )
}
