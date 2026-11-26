import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { MtConfig, Settings } from '@mt/core'
import { DEFAULT_MT_CONFIG, Store, annotate, useCase } from '@mt/core'
import { VAULT_IGNORE_PATTERNS, ensureIgnorePatterns } from '../utils/gitignore.js'
import { ensureProjectMasterKey } from './master-key.js'
import {
  ensureSlotConfig,
  ensureSlotScaffold,
  logSlotScaffold,
  readSlotConfigOverrides,
} from './utils/slot-scaffold.js'

export type { Settings }

/**
 * Options for `mt init` command.
 */
export interface InitOptions {
  /** Project name (defaults to 'my-book-project') */
  projectName?: string
  /** Settings to include in mt.json (triggers sample pipeline creation when provided) */
  settings?: Settings
  /** Overwrite existing mt.json / pipelines/example.ts instead of failing */
  force?: boolean
  /** Do not generate `.mt/master.key` for the embedded secret store */
  noMasterKey?: boolean
}

/**
 * `mt init` — scaffold a new Mt project.
 * Creates mt.json, .mt/ directory, and optionally a sample pipeline.
 * Sample pipeline is only created when `settings` are provided.
 * Refuses to overwrite an existing mt.json or pipelines/example.ts unless `force` is set.
 */
export async function initCommand(options: InitOptions = {}): Promise<void> {
  const projectRoot = process.cwd()
  const projectName = options.projectName ?? 'my-book-project'
  const hasSettings = options.settings && Object.keys(options.settings).length > 0

  // Guard: never overwrite user files without --force (checked before any write)
  const configPath = join(projectRoot, 'mt.json')
  const samplePipelinePath = join(projectRoot, 'pipelines', 'example.ts')
  const targets = [configPath, ...(hasSettings ? [samplePipelinePath] : [])]
  const existing: string[] = []
  for (const target of targets) {
    try {
      await access(target)
      existing.push(target)
    } catch {
      // does not exist — safe to write
    }
  }
  if (existing.length > 0 && !options.force) {
    console.error(
      `Error: refusing to overwrite existing file(s): ${existing.join(', ')}. Use --force to overwrite.`,
    )
    process.exit(1)
  }

  // `--force` rewrites mt.json but never drops the operator's slot setup
  const slotOverrides = options.force ? await readSlotConfigOverrides(projectRoot) : {}

  const config: MtConfig = {
    ...DEFAULT_MT_CONFIG,
    project: { ...DEFAULT_MT_CONFIG.project, name: projectName },
    ...slotOverrides,
    ...(hasSettings && { settings: options.settings }),
  }
  ensureSlotConfig(config as unknown as Record<string, unknown>)

  const store = new Store(join(projectRoot, '.mt'))

  // Create mt.json
  const { writeFile: fsWriteFile, mkdir } = await import('node:fs/promises')
  await fsWriteFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8')
  console.log(`Created ${configPath}`)

  // Slot templates are written once; an existing edited file is skipped, even with --force
  logSlotScaffold(await ensureSlotScaffold(projectRoot))

  // Create .mt/ directories
  await store.ensureDir()
  await store.ensureDir('runs')
  await store.ensureDir('cache')
  console.log(`Created ${store.getRoot()}/`)

  // Keep the state dir and every vault file out of git
  const ignored = await ensureIgnorePatterns(projectRoot, VAULT_IGNORE_PATTERNS)
  if (ignored.length > 0) {
    console.log(`Added to .gitignore: ${ignored.join(', ')}`)
  }

  // Fresh install: private master key for the embedded secret store (never the public default)
  if (!options.noMasterKey) {
    const outcome = await ensureProjectMasterKey(projectRoot)
    if (outcome.status === 'created') {
      console.log(`Created ${outcome.path} (mode 0600)`)
      console.log(
        '  BACK UP .mt/master.key: losing it makes embed secrets unrecoverable. It is gitignored, never commit it.',
      )
    } else if (outcome.status === 'skipped') {
      console.log(`Skipped master key: ${outcome.reason}`)
    }
  }

  // Create sample pipeline only when settings are provided
  if (hasSettings) {
    const pipelinesDir = join(projectRoot, 'pipelines')
    await mkdir(pipelinesDir, { recursive: true })
    const sampleContent = `import { definePipeline, source, target } from '@mt/core'

export default definePipeline({
  id: 'example',
  retry: { max: 3, backoffMs: 1000, strategy: 'exp' },
  onError: 'fail-run',
})
  .from(source('jsonl://./input.jsonl'))
  .to(target('jsonl://./output.jsonl'))
`
    await fsWriteFile(samplePipelinePath, sampleContent, 'utf-8')
    console.log(`Created ${samplePipelinePath}`)

    console.log('\n\u2728 Project initialized with sample pipeline! Next steps:')
    console.log('  1. Edit mt.json with your book metadata')
    console.log('  2. Customize pipelines in ./pipelines/')
    console.log('  3. Run: mt run ./pipelines/example.ts')
  } else {
    console.log('\n\u2728 Project initialized! Next steps:')
    console.log('  1. Edit mt.json with your book metadata')
    console.log('  2. Create pipelines in ./pipelines/')
    console.log('  3. Run: mt init --settings <json> to create a sample pipeline')
  }
}

annotate(
  initCommand,
  useCase('UC001', {
    name: 'Initialize project',
    description: 'Scaffold mt.json, .mt/, and an optional sample pipeline.',
  }),
)
