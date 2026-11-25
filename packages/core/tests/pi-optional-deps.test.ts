import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

interface CoreManifest {
  optionalDependencies?: Record<string, string>
}

const manifest = JSON.parse(
  readFileSync(join(packageRoot, 'package.json'), 'utf-8'),
) as CoreManifest

function resolvable(specifier: string): boolean {
  try {
    require.resolve(specifier)
    return true
  } catch {
    return false
  }
}

describe('Pi optional dependencies', () => {
  it('declares the Pi packages as optional dependencies', () => {
    expect(manifest.optionalDependencies?.['@mariozechner/pi-coding-agent']).toMatch(/^\^\d+\./)
    expect(manifest.optionalDependencies?.['@mariozechner/pi-ai']).toMatch(/^\^\d+\./)
  })

  it('resolves the Pi packages when they are installed', () => {
    // Optional deps may be skipped by the installer; the agent layer must stay loadable without them.
    if (!resolvable('@mariozechner/pi-coding-agent')) return
    expect(resolvable('@mariozechner/pi-ai')).toBe(true)
  })

  it('exposes the Pi entry points used by the agent layer', async () => {
    if (!resolvable('@mariozechner/pi-coding-agent')) return
    const agent = await import('@mariozechner/pi-coding-agent')
    expect(typeof agent.createAgentSession).toBe('function')
    expect(typeof agent.defineTool).toBe('function')
    const ai = await import('@mariozechner/pi-ai')
    expect(typeof ai.Type.Object).toBe('function')
  })

  it('has no ollama model preset, so a custom Model object is required', async () => {
    if (!resolvable('@mariozechner/pi-ai')) return
    const ai = (await import('@mariozechner/pi-ai')) as unknown as {
      getModel?: (provider: string, id: string) => unknown
    }
    if (typeof ai.getModel !== 'function') return
    expect(ai.getModel('openai', 'gpt-4o')).toBeDefined()
    expect(ai.getModel('ollama', 'deepseek-v4.1-flash:cloud')).toBeUndefined()
  })
})
