import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// Widened to `string` on purpose: a literal specifier makes `tsc` resolve the module at
// typecheck time, and these are optional deps that may not be installed.
const PI_CODING_AGENT: string = '@mariozechner/pi-coding-agent'
const PI_AI: string = '@mariozechner/pi-ai'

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
    expect(manifest.optionalDependencies?.[PI_CODING_AGENT]).toMatch(/^\^\d+\./)
    expect(manifest.optionalDependencies?.[PI_AI]).toMatch(/^\^\d+\./)
  })

  it('resolves the Pi packages when they are installed', () => {
    // Optional deps may be skipped by the installer; the agent layer must stay loadable without them.
    if (!resolvable(PI_CODING_AGENT)) return
    expect(resolvable(PI_AI)).toBe(true)
  })

  it('exposes the Pi entry points used by the agent layer', async () => {
    if (!resolvable(PI_CODING_AGENT)) return
    const agent = (await import(PI_CODING_AGENT)) as {
      createAgentSession?: unknown
      defineTool?: unknown
    }
    expect(typeof agent.createAgentSession).toBe('function')
    expect(typeof agent.defineTool).toBe('function')
    const ai = (await import(PI_AI)) as { Type?: { Object?: unknown } }
    expect(typeof ai.Type?.Object).toBe('function')
  })

  it('has no ollama model preset, so a custom Model object is required', async () => {
    if (!resolvable(PI_AI)) return
    const ai = (await import(PI_AI)) as unknown as {
      getModel?: (provider: string, id: string) => unknown
    }
    if (typeof ai.getModel !== 'function') return
    expect(ai.getModel('openai', 'gpt-4o')).toBeDefined()
    expect(ai.getModel('ollama', 'deepseek-v4.1-flash:cloud')).toBeUndefined()
  })
})
