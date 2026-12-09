import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type ToolContext, type Vault, loadVault, readMtConfigSync } from '@mt/core'
import {
  type EntitiesArtifact,
  type LlmConfigLayer,
  type PreprocessReport,
  assertSummaryIsShort,
  chapterBodyOf,
  digitMultiset,
  lintLineParity,
  probeLlmConfig,
  readLlmConfig,
} from '@mt/tools'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { llmConfigPath } from '../lib/llm.js'
import { SAMPLE_DIR, clean, normalizeBook, privateSampleRoot, run } from './helpers.js'

/**
 * Opt-in real-model smoke gate: one chapter through summary, ner, preprocess and translate.
 * The default suite never touches the network; export `MT_SMOKE_REAL=1` (and a real backend via
 * `MT_LLM_TOOL` / `MT_LLM_MODEL` / the vault) to run it.
 */
const ENABLED = process.env.MT_SMOKE_REAL === '1'
const CHAPTER = 1
const PROBE_OPTIONS = { maxTokens: 2048, timeoutMs: 120_000 }
const STAGE_TIMEOUT_MS = 300_000

function realConfig() {
  return readLlmConfig(process.env, llmConfigPath)
}

const REAL = ENABLED && realConfig().tool !== 'mock'

/** The nearest ancestor holding the project vault (mirrors `check-llm.ts`). */
function findVaultRoot(start: string): string {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, '.mt', 'vault.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

function toolCtx(vault?: Vault): ToolContext {
  return {
    run: {
      global: {
        settings: readMtConfigSync(SAMPLE_DIR).settings ?? {},
        env: process.env,
        ...(vault ? { vault } : {}),
        project: { root: SAMPLE_DIR },
      },
    },
  } as unknown as ToolContext
}

async function probeCtx(withVault: boolean): Promise<ToolContext> {
  if (!withVault) return toolCtx()
  const vault = await loadVault(findVaultRoot(SAMPLE_DIR), process.env).catch(() => undefined)
  return toolCtx(vault)
}

/** The picked backend as a config layer: `MT_LLM_TOOL` names a tool, not a provider. */
function probeLayer(): LlmConfigLayer {
  const config = realConfig()
  const provider = config.tool === 'ollama' || config.tool === 'router' ? config.tool : 'openrouter'
  return { provider, model: config.model, ...(config.use ? { use: config.use } : {}) }
}

/** Env for every spawned run: the real backend plus one chapter, never the offline mock. */
function realEnv(): Record<string, string> {
  const config = realConfig()
  return {
    MT_LLM_TOOL: config.tool,
    ...(config.model ? { MT_LLM_MODEL: config.model } : {}),
    ...(config.use ? { MT_LLM_USE: config.use } : {}),
    MT_ONLY_CHAPTERS: String(CHAPTER),
    MT_FORCE_CHAPTERS: '1',
    MT_FORCE_BRANCH: 'preprocess',
  }
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

describe.skipIf(!REAL)('real-model smoke gate (one chapter)', () => {
  let root = ''
  let normalized = ''
  let summary = ''
  let entities: EntitiesArtifact
  let report: PreprocessReport
  let prepared = ''
  let ru = ''
  let hasFailure = false

  beforeAll(async () => {
    const config = realConfig()
    const layer = probeLayer()
    const probe = await probeLlmConfig(
      await probeCtx(config.use !== undefined),
      layer,
      PROBE_OPTIONS,
    )
    expect(
      probe.ok,
      `real backend ${config.tool}/${config.model} did not answer: ${probe.reason ?? 'unknown'}`,
    ).toBe(true)

    root = await privateSampleRoot('real-smoke')
    const env = realEnv()
    const chapters = join(root, 'chapters')
    normalizeBook(env, root)
    run('03-preparation.ts', { pipeline: 'summary', env, cwd: root, timeout: STAGE_TIMEOUT_MS })
    run('03-preparation.ts', { pipeline: 'ner', env, cwd: root, timeout: STAGE_TIMEOUT_MS })
    run('03-preparation.ts', { pipeline: 'preprocess', env, cwd: root, timeout: STAGE_TIMEOUT_MS })
    run('03-preparation.ts', { pipeline: 'fixate', env, cwd: root, timeout: STAGE_TIMEOUT_MS })
    run('04-translation.ts', {
      pipeline: 'translateChunks',
      env,
      cwd: root,
      timeout: STAGE_TIMEOUT_MS,
    })
    run('04-translation.ts', {
      pipeline: 'translateTitles',
      env,
      cwd: root,
      timeout: STAGE_TIMEOUT_MS,
    })

    normalized = await readFile(join(chapters, 'normalized', `chapter${CHAPTER}.md`), 'utf-8')
    summary = await readFile(join(chapters, 'schema', `chapter${CHAPTER}.summary.md`), 'utf-8')
    entities = JSON.parse(
      await readFile(join(chapters, 'schema', 'entities.json'), 'utf-8'),
    ) as EntitiesArtifact
    report = JSON.parse(
      await readFile(join(chapters, 'schema', 'preprocess-report.json'), 'utf-8'),
    ) as PreprocessReport
    prepared = await readFile(join(chapters, 'prepared', `chapter${CHAPTER}.md`), 'utf-8')
    ru = await readFile(join(chapters, 'ru', `chapter${CHAPTER}.md`), 'utf-8')
  }, 1_800_000)

  afterEach(({ task }) => {
    if (task.result?.state === 'fail') hasFailure = true
  })

  afterAll(async () => {
    if (root !== '' && !hasFailure) await clean(root)
  })

  it('writes a non-empty summary that is not a whole-chapter fallback', () => {
    const block = (summary.split('## Summary')[1] ?? '').trim()
    const bullets = assertSummaryIsShort(CHAPTER, 'smoke', block, normalized)
    expect(bullets.length).toBeGreaterThan(0)
    for (const line of bullets) expect(line.startsWith('- ')).toBe(true)
    expect(words(block)).toBeLessThanOrEqual(words(chapterBodyOf(normalized)) * 0.25)
  })

  it('grounds every named entity in the chapter text', () => {
    expect(entities.version).toBe(1)
    expect(entities.entities.length).toBeGreaterThan(0)
    for (const entity of entities.entities) {
      expect(normalized.includes(entity.name), entity.name).toBe(true)
      expect(entity.count).toBeGreaterThanOrEqual(1)
      expect(entity.chapters).toContain(CHAPTER)
    }
  })

  it('keeps the chapter line count and digits through preprocess', () => {
    // A real reply often drops the final newline; the emitted chapter is compared trimmed.
    expect(prepared.trim().split('\n').length).toBe(normalized.trim().split('\n').length)
    expect(digitMultiset(prepared)).toBe(digitMultiset(normalized))
    const row = report.chapters.find((chapter) => chapter.n === CHAPTER)
    expect(row, 'preprocess report row for chapter 1').toBeDefined()
    expect(row?.digitsEqual).toBe(true)
    expect(report.forced).toBe(true)
  })

  it('maps translated lines positionally 1:1 onto the prepared chapter', () => {
    expect(ru.split('\n').length).toBe(prepared.split('\n').length)
    const parity = lintLineParity(prepared, ru)
    expect(parity.ok, JSON.stringify(parity.issues.slice(0, 3))).toBe(true)
    expect(parity.cyrillicRatio).toBeGreaterThan(0.5)
    expect(ru.startsWith('# ')).toBe(true)
    expect(/[А-Яа-яЁё]/.test(ru.split('\n')[0] ?? ''), 'translated heading').toBe(true)
  })

  it('leaves no blank line where the source has text', () => {
    const enLines = prepared.split('\n')
    const ruLines = ru.split('\n')
    enLines.forEach((en, index) => {
      if (en.trim() === '') return
      expect((ruLines[index] ?? '').trim(), `line ${index + 1}`).not.toBe('')
    })
  })
})
