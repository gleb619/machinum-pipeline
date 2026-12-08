import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Agent skill document behind `GET /api/skill` (T380).
 *
 * `docs/SKILL.md` is the single source of truth; `packages/cli/src/generated/skill-content.ts`
 * embeds the copy `mt skill` prints. The backend may not import `@mt/cli`
 * (`tests/layers.arch.test.ts`), so this module reads both files and compares them. The comparison
 * is the same one `packages/cli/tests/commands/skill.test.ts` performs.
 *
 * `docs/SKILL.md` and the generated module are repository files, not served-project files: the
 * screen describes the tool, not the project. When neither file is on disk (for example, the
 * compiled binary), the surface reports `available: false` instead of failing.
 */

export const SKILL_DOC = join('docs', 'SKILL.md')

export const GENERATED_SKILL = join('packages', 'cli', 'src', 'generated', 'skill-content.ts')

/** Agent skill folders written by `mt skill --install --target <name>`. Mirrors `SKILL_TARGETS`. */
export const SKILL_INSTALL_TARGETS = [
  { name: 'agents', dir: '.agent/skills/mt', command: 'mt skill --install --target agents' },
  { name: 'claude', dir: '.claude/skills/mt', command: 'mt skill --install --target claude' },
  { name: 'codex', dir: '.codex/skills/mt', command: 'mt skill --install --target codex' },
  { name: 'opencode', dir: '.opencode/skills/mt', command: 'mt skill --install --target opencode' },
] as const

export type SkillInstallTarget = (typeof SKILL_INSTALL_TARGETS)[number]

export type SkillDriftStatus = 'ok' | 'drift' | 'unknown'

export type SkillSourceKind = 'doc' | 'bundled'

export interface SkillDrift {
  status: SkillDriftStatus
  detail: string
}

export interface SkillSurface {
  schemaVersion: 1
  /** Path of the copy `text` came from. */
  source: string
  /** Which copy `text` came from: the repository document or the bundled CLI copy. */
  sourceKind: SkillSourceKind
  /** False when no copy can be read; the screen then shows the unavailable state. */
  available: boolean
  version: string | null
  text: string
  /** SHA-256 of `text` in lowercase hex; `null` when unavailable. */
  hash: string | null
  bytes: number
  drift: SkillDrift
  installTargets: SkillInstallTarget[]
}

export interface GeneratedSkill {
  version: string | null
  text: string
}

/**
 * Decode `SKILL_VERSION` and `SKILL_MD` from the generated module source.
 *
 * The generator emits one escaped string literal per export, so a backreference scan is enough;
 * the module is never evaluated.
 */
export function decodeGeneratedSkill(source: string): GeneratedSkill {
  return {
    version: readLiteral(source, 'SKILL_VERSION'),
    text: readLiteral(source, 'SKILL_MD') ?? '',
  }
}

function readLiteral(source: string, name: string): string | null {
  const pattern = new RegExp(`export const ${name} =\\s*(['"])((?:\\\\.|(?!\\1).)*)\\1`)
  const match = pattern.exec(source)
  if (!match) return null
  return unescapeLiteral(match[2] ?? '')
}

function unescapeLiteral(literal: string): string {
  return literal.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_match, code: string) => {
    if (code.startsWith('u')) return String.fromCharCode(Number.parseInt(code.slice(1), 16))
    if (code === 'n') return '\n'
    if (code === 'r') return '\r'
    if (code === 't') return '\t'
    return code
  })
}

function versionOfSkillDoc(text: string): string | null {
  return /skill-version:\s*([^\s|]+)/.exec(text)?.[1] ?? null
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Compare the canonical document with the bundled copy. Equal bytes mean `mt skill` prints the
 * current document, so `pnpm test` would pass the drift guard too.
 */
export function diffSkill(doc: string | null, bundled: string | null): SkillDrift {
  if (doc === null || bundled === null) {
    return {
      status: 'unknown',
      detail: 'Cannot compare: docs/SKILL.md or the bundled copy is missing.',
    }
  }
  if (doc === bundled) {
    return { status: 'ok', detail: 'docs/SKILL.md matches the copy `mt skill` prints.' }
  }
  return {
    status: 'drift',
    detail: 'docs/SKILL.md differs from the bundled copy. Run `pnpm --filter=@mt/cli gen:skill`.',
  }
}

/** Resolve the whole surface from already-read sources. Pure, so tests can force a drift. */
export function skillSurfaceFrom(
  doc: string | null,
  generated: GeneratedSkill | null,
): SkillSurface {
  const docText = doc !== null && doc !== '' ? doc : null
  const bundledText = generated?.text ? generated.text : null
  const sourceKind: SkillSourceKind =
    docText !== null ? 'doc' : bundledText !== null ? 'bundled' : 'doc'
  const text = docText ?? bundledText ?? ''
  const available = text !== ''
  return {
    schemaVersion: 1,
    source: sourceKind === 'doc' ? SKILL_DOC : GENERATED_SKILL,
    sourceKind,
    available,
    version: versionOfSkillDoc(text) ?? generated?.version ?? null,
    text,
    hash: available ? sha256(text) : null,
    bytes: Buffer.byteLength(text, 'utf8'),
    drift: diffSkill(docText, bundledText),
    installTargets: SKILL_INSTALL_TARGETS.map((target) => ({ ...target })),
  }
}

/**
 * Read both repository copies and build the surface.
 *
 * The module directory is the first candidate so a normal dev server works. The served project
 * root and the process directory follow, which keeps `mt serve` started from the repository
 * working from the compiled binary, where the module path is virtual.
 */
export async function buildSkillSurface(): Promise<SkillSurface> {
  const starts = [
    dirname(fileURLToPath(import.meta.url)),
    process.env.MT_PROJECT_ROOT,
    process.cwd(),
  ].filter((start): start is string => typeof start === 'string' && start !== '')
  const root = starts.map(findRepoRoot).find((candidate) => candidate !== null) ?? null
  if (root === null) return skillSurfaceFrom(null, null)
  const [doc, generatedSource] = await Promise.all([
    readText(join(root, SKILL_DOC)),
    readText(join(root, GENERATED_SKILL)),
  ])
  return skillSurfaceFrom(
    doc,
    generatedSource === null ? null : decodeGeneratedSkill(generatedSource),
  )
}

function findRepoRoot(start: string): string | null {
  let current = start
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, SKILL_DOC)) && existsSync(join(current, GENERATED_SKILL))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}
