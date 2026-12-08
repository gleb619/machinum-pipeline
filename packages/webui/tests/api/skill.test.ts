import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import {
  GENERATED_SKILL,
  SKILL_DOC,
  SKILL_INSTALL_TARGETS,
  decodeGeneratedSkill,
  diffSkill,
  skillSurfaceFrom,
} from '../../server/utils/skill-catalogue.js'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

interface SkillBody {
  schemaVersion: number
  source: string
  sourceKind: string
  available: boolean
  version: string | null
  text: string
  hash: string | null
  bytes: number
  drift: { status: string; detail: string }
  installTargets: Array<{ name: string; dir: string; command: string }>
}

describe('skill catalogue', () => {
  it('decodes the generated module without evaluating it', () => {
    const source = [
      'export const SKILL_SOURCE = "docs/SKILL.md"',
      "export const SKILL_VERSION = '1.58.0'",
      'export const SKILL_MD =',
      '  "---\\nname: mt\\n---\\n<!-- skill-version: 1.58.0 -->\\n"',
    ].join('\n')
    expect(decodeGeneratedSkill(source)).toEqual({
      version: '1.58.0',
      text: '---\nname: mt\n---\n<!-- skill-version: 1.58.0 -->\n',
    })
  })

  it('reports drift only when the two copies differ', () => {
    expect(diffSkill('same', 'same').status).toBe('ok')
    expect(diffSkill('doc', 'bundled').status).toBe('drift')
    expect(diffSkill(null, 'bundled').status).toBe('unknown')
    expect(diffSkill('doc', null).status).toBe('unknown')
  })

  it('renders the repository document and labels its source', () => {
    const doc = '<!-- skill-version: 9.9.9 -->\nbody'
    const surface = skillSurfaceFrom(doc, null)
    expect(surface.available).toBe(true)
    expect(surface.sourceKind).toBe('doc')
    expect(surface.source).toBe(SKILL_DOC)
    expect(surface.version).toBe('9.9.9')
    expect(surface.text).toBe(doc)
    expect(surface.hash).toBe(createHash('sha256').update(surface.text).digest('hex'))
    expect(surface.bytes).toBe(Buffer.byteLength(doc))
    expect(surface.drift.status).toBe('unknown')
  })

  it('falls back to the bundled copy and labels that source', () => {
    const bundled = '<!-- skill-version: 1.2.3 -->\nbundled body'
    const surface = skillSurfaceFrom(null, { version: '1.2.3', text: bundled })
    expect(surface.available).toBe(true)
    expect(surface.sourceKind).toBe('bundled')
    expect(surface.source).toBe(GENERATED_SKILL)
    expect(surface.text).toBe(bundled)
    expect(surface.hash).toBe(createHash('sha256').update(surface.text).digest('hex'))
    expect(surface.version).toBe('1.2.3')
    expect(surface.drift.status).toBe('unknown')
  })

  it('prefers the document over a stale bundled copy and reports the drift', () => {
    const doc = '<!-- skill-version: 2.0.0 -->\ndoc body'
    const bundled = { version: '1.0.0', text: '<!-- skill-version: 1.0.0 -->\nold body' }
    const surface = skillSurfaceFrom(doc, bundled)
    expect(surface.sourceKind).toBe('doc')
    expect(surface.source).toBe(SKILL_DOC)
    expect(surface.text).toBe(doc)
    expect(surface.hash).toBe(createHash('sha256').update(surface.text).digest('hex'))
    expect(surface.version).toBe('2.0.0')
    expect(surface.drift.status).toBe('drift')
  })

  it('is unavailable when neither copy exists', () => {
    const surface = skillSurfaceFrom(null, null)
    expect(surface.sourceKind).toBe('doc')
    expect(surface.source).toBe(SKILL_DOC)
    expect(surface.available).toBe(false)
    expect(surface.text).toBe('')
    expect(surface.hash).toBeNull()
    expect(surface.version).toBeNull()
  })

  it('mirrors the CLI install targets', async () => {
    const source = await readFile(
      join(repoRoot, 'packages', 'cli', 'src', 'commands', 'skill.ts'),
      'utf8',
    )
    const block = /export const SKILL_TARGETS = \{([\s\S]*?)\} as const/.exec(source)?.[1] ?? ''
    const rows = [...block.matchAll(/(\w+):\s*'([^']+)'/g)].map((match) => ({
      name: match[1] as string,
      dir: match[2] as string,
    }))
    expect(SKILL_INSTALL_TARGETS.map(({ name, dir }) => ({ name, dir }))).toEqual(rows)
    expect(SKILL_INSTALL_TARGETS.map((target) => target.command)).toEqual(
      rows.map((row) => `mt skill --install --target ${row.name}`),
    )
  })
})

describe('GET /api/skill', () => {
  let handle: BackendHandle
  let previousToken: string | undefined

  beforeAll(async () => {
    previousToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    handle = await startBackend({
      port: 0,
      host: '127.0.0.1',
      router: false,
      projectRoot: repoRoot,
    })
  })

  afterAll(async () => {
    await handle.close()
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
  })

  async function skill(): Promise<SkillBody> {
    const response = await fetch(`${handle.url}/api/skill`)
    expect(response.status).toBe(200)
    return (await response.json()) as SkillBody
  }

  it('serves the current document, its hash and an in-sync drift status', async () => {
    const body = await skill()
    const doc = await readFile(join(repoRoot, SKILL_DOC), 'utf8')

    expect(body.schemaVersion).toBe(1)
    expect(body.source).toBe(SKILL_DOC)
    expect(body.sourceKind).toBe('doc')
    expect(body.available).toBe(true)
    expect(body.text).toBe(doc)
    expect(body.hash).toBe(createHash('sha256').update(doc).digest('hex'))
    expect(body.bytes).toBe(Buffer.byteLength(doc))
    expect(body.version).toBe(/skill-version:\s*([^\s|]+)/.exec(doc)?.[1])
    expect(body.drift.status).toBe('ok')
    expect(body.drift.detail).toContain('mt skill')
  })

  it('lists every install target with a copyable command', async () => {
    const body = await skill()
    expect(body.installTargets).toEqual(SKILL_INSTALL_TARGETS.map((target) => ({ ...target })))
    expect(body.installTargets.map((target) => target.name)).toEqual([
      'agents',
      'claude',
      'codex',
      'opencode',
    ])
  })

  it('reads the same document the generated module embeds', async () => {
    const generated = await readFile(join(repoRoot, GENERATED_SKILL), 'utf8')
    const decoded = decodeGeneratedSkill(generated)
    expect(decoded.text).toBe(await readFile(join(repoRoot, SKILL_DOC), 'utf8'))
  })
})
