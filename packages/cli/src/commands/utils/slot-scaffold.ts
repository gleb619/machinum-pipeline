import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_SLOT, atomicWriteFile, pathExists } from '@mt/core'
import type { MtConfig } from '@mt/core'
import { gitSlotTemplateSource, metricsSlotTemplateSource } from '@mt/waypoint'

/**
 * Slot scaffolding shared by `mt init` and `mt install` (see `docs/plans/slot-scheme.md`).
 * The template files carry real pipeline code, so they are written once and never overwritten:
 * the operator edits them freely. The `mt.json` side is merged in only when a key is absent.
 */

/** One template file plus the `mt.json -> slots` declaration that binds it. */
interface SlotTemplateScaffold {
  readonly name: string
  /** Project-relative path, also used in log lines. */
  readonly file: string
  readonly source: () => string
  readonly binding: {
    from: string
    pipelines: string[]
    exclude: string[]
    enabled: boolean
  }
}

/**
 * Templates written by `mt init`, in `mt.json -> slots` order (outermost first).
 * Metrics applies to every pipe; the git wrapper is opt-in via `enabled: false`.
 */
export const SLOT_TEMPLATES: readonly SlotTemplateScaffold[] = [
  {
    name: 'metrics',
    file: 'slots/metrics.ts',
    source: metricsSlotTemplateSource,
    binding: { from: './slots/metrics.ts', pipelines: ['*'], exclude: [], enabled: true },
  },
  {
    name: 'git',
    file: 'slots/git.ts',
    source: gitSlotTemplateSource,
    binding: { from: './slots/git.ts', pipelines: ['*'], exclude: [], enabled: false },
  },
]

/** The `meta` + `slots` block a fresh `mt.json` gets, in declaration order. */
export function slotConfigDefaults(): Pick<MtConfig, 'meta' | 'slots'> {
  const slots: Record<string, SlotTemplateScaffold['binding']> = {}
  for (const template of SLOT_TEMPLATES) slots[template.name] = { ...template.binding }
  return { meta: { slot: DEFAULT_SLOT }, slots }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Add the missing `meta.slot` and `slots` keys to a raw `mt.json` object in place.
 * An existing `slots` key is never touched (user edits win). Returns whether anything changed.
 */
export function ensureSlotConfig(raw: Record<string, unknown>): boolean {
  let changed = false
  if (raw.meta === undefined) {
    raw.meta = { slot: DEFAULT_SLOT }
    changed = true
  } else if (isPlainObject(raw.meta) && raw.meta.slot === undefined) {
    raw.meta.slot = DEFAULT_SLOT
    changed = true
  }
  if (raw.slots === undefined) {
    raw.slots = slotConfigDefaults().slots
    changed = true
  }
  return changed
}

/** `meta` / `slots` from an existing `mt.json`, carried over by `mt init --force`. */
export async function readSlotConfigOverrides(
  projectRoot: string,
): Promise<Pick<MtConfig, 'meta' | 'slots'>> {
  const raw = await readRawConfig(projectRoot)
  const overrides: Pick<MtConfig, 'meta' | 'slots'> = {}
  if (raw?.meta !== undefined) overrides.meta = raw.meta as MtConfig['meta']
  if (raw?.slots !== undefined) overrides.slots = raw.slots as MtConfig['slots']
  return overrides
}

/** Outcome of {@link ensureSlotScaffold}, used for the command log lines. */
export interface SlotScaffoldResult {
  readonly created: readonly string[]
  readonly skipped: readonly string[]
  readonly configChanged: boolean
}

/**
 * Write `slots/*.ts` once (skip when present) and add the missing `mt.json` slot keys.
 * Idempotent: an existing file and an existing `slots` block are left exactly as edited.
 */
export async function ensureSlotScaffold(projectRoot: string): Promise<SlotScaffoldResult> {
  const created: string[] = []
  const skipped: string[] = []
  for (const template of SLOT_TEMPLATES) {
    const filePath = join(projectRoot, template.file)
    if (await pathExists(filePath)) {
      skipped.push(template.file)
      continue
    }
    await atomicWriteFile(filePath, template.source(), { createParent: true })
    created.push(template.file)
  }
  return { created, skipped, configChanged: await addSlotConfig(projectRoot) }
}

/** Print the scaffold outcome on the console (plain command output, not a log line). */
export function logSlotScaffold(result: SlotScaffoldResult): void {
  for (const file of result.created) console.log(`Created ${file}`)
  for (const file of result.skipped) console.log(`Skipped ${file} (already exists; edit freely)`)
  if (result.configChanged) console.log('Added slot templates to mt.json')
}

async function addSlotConfig(projectRoot: string): Promise<boolean> {
  const configPath = join(projectRoot, 'mt.json')
  const raw = await readRawConfig(projectRoot)
  if (!raw || !ensureSlotConfig(raw)) return false
  await atomicWriteFile(configPath, `${JSON.stringify(raw, null, 2)}\n`)
  return true
}

/** The raw `mt.json` object (imports left intact), or undefined when missing/malformed. */
async function readRawConfig(projectRoot: string): Promise<Record<string, unknown> | undefined> {
  let text: string
  try {
    text = await readFile(join(projectRoot, 'mt.json'), 'utf-8')
  } catch {
    return undefined
  }
  try {
    const value: unknown = JSON.parse(text)
    return isPlainObject(value) ? value : undefined
  } catch {
    return undefined
  }
}
