import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DEFAULT_MT_CONFIG, pathExists, readMtConfig } from '@mt/core'
import type { MtConfig } from '@mt/core'
import { maskSecrets } from '../../utils/mask.js'
import { enrichRun, scanRuns } from './runs.js'
import { measurePath, topLevelEntries } from './size.js'
import type { CollectedInfo, InfoDocument } from './types.js'
import {
  deepMerge,
  isNotFound,
  isPlainObject,
  mtHome,
  pathIsFile,
  projectNameOf,
  safeConfigError,
  toMb,
} from './util.js'

export async function collectInfo(projectRoot: string, runsLimit: number): Promise<CollectedInfo> {
  const warnings: string[] = []
  const configPath = join(projectRoot, 'mt.json')
  const configExists = await pathIsFile(configPath)

  let rawConfig: Partial<MtConfig>
  try {
    rawConfig = await readMtConfig(projectRoot)
  } catch (error) {
    throw new Error(
      `Cannot read project config ${configPath}: ${safeConfigError(error)}. Fix the JSON syntax and retry.`,
    )
  }

  const imports = await readDeclaredImports(configPath, warnings)
  const effective = deepMerge(DEFAULT_MT_CONFIG as unknown, rawConfig as unknown)
  const effectiveConfig = isPlainObject(effective) ? (effective as Record<string, unknown>) : {}
  const maskedConfig = maskSecrets(effectiveConfig)
  const projectName = projectNameOf(maskedConfig, projectRoot)

  const stateRoot = join(projectRoot, '.mt')
  const stateExists = await pathExists(stateRoot)
  const total = stateExists
    ? await measurePath(stateRoot)
    : { exists: false, type: 'file' as const, bytes: 0, files: 0 }
  const entries = stateExists ? await topLevelEntries(stateRoot) : []
  const runStates = await scanRuns(join(stateRoot, 'runs'), warnings)
  const byState: Record<string, number> = {}
  for (const run of runStates) byState[run.state] = (byState[run.state] ?? 0) + 1
  const latestRun = runStates[0] ?? null
  const runLimit = runsLimit === 0 ? runStates.length : runsLimit
  const runList = await Promise.all(runStates.slice(0, runLimit).map(enrichRun))

  const secretsConfig = isPlainObject(effectiveConfig.secrets) ? effectiveConfig.secrets : {}
  const envFile =
    typeof secretsConfig.envFile === 'string'
      ? secretsConfig.envFile
      : DEFAULT_MT_CONFIG.secrets.envFile
  const envFilePath = resolve(projectRoot, envFile)
  const vaultPath = join(stateRoot, 'vault.json')
  const projectMasterKey = join(stateRoot, 'master.key')
  const userMasterKey = join(mtHome(), 'master.key')

  const [envFilePresent, vaultPresent, projectMasterKeyPresent, userMasterKeyPresent] =
    await Promise.all([
      pathIsFile(envFilePath),
      pathIsFile(vaultPath),
      pathIsFile(projectMasterKey),
      pathIsFile(userMasterKey),
    ])

  const info: InfoDocument = {
    schemaVersion: 1,
    project: {
      name: projectName,
      root: projectRoot,
      configPath,
      configExists,
      imports,
    },
    config: maskedConfig,
    state: {
      root: stateRoot,
      exists: stateExists,
      totalBytes: total.bytes,
      totalMb: toMb(total.bytes),
      entries,
      runs: {
        total: runStates.length,
        byState,
        latest: latestRun
          ? {
              runId: latestRun.runId,
              pipelineId: latestRun.pipelineId,
              state: latestRun.state,
              startedAt: latestRun.startedAt,
            }
          : null,
      },
      runList,
    },
    secrets: {
      envFile,
      envFilePresent,
      vaultFile: vaultPath,
      vaultPresent,
      masterKey: projectMasterKeyPresent ? 'project' : userMasterKeyPresent ? 'user' : 'default',
    },
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
  }

  return {
    info,
    warnings,
    secretsPaths: {
      projectMasterKey,
      userMasterKey,
      projectMasterKeyPresent,
      userMasterKeyPresent,
    },
  }
}

async function readDeclaredImports(configPath: string, warnings: string[]): Promise<string[]> {
  try {
    const raw = await readFile(configPath, 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainObject(parsed)) return []
    const imports = parsed.imports
    if (!Array.isArray(imports)) return []
    return imports.filter((entry): entry is string => typeof entry === 'string')
  } catch (error) {
    if (isNotFound(error)) return []
    warnings.push(`Could not read declared imports from ${configPath}: ${safeConfigError(error)}`)
    return []
  }
}
