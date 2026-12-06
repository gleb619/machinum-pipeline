import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')
const BIOME_BIN = join(rootDir, 'node_modules', '.bin', 'biome')
const CONFIG = join(rootDir, 'biome.json')

/** Leftover private project root of a sample test that was killed mid-run. */
const PROBE_DIR = '.mt-translate-chapters-probe'

/** The file that broke the T543 merge gate: `mt.json` written unformatted by the fixture copy. */
const PROBE_FILE = join(PROBE_DIR, 'mt.json')

const UNFORMATTED_JSON = '{"chapter":  1,  "steps":["a","b"]}\n'

interface BiomeConfig {
  files?: { ignore?: string[] }
}

interface BiomeRun {
  code: number
  output: string
}

async function probeProject(mutate?: (config: BiomeConfig) => void): Promise<string> {
  const text = await readFile(CONFIG, 'utf-8')
  let configText = text
  if (mutate !== undefined) {
    const config = JSON.parse(text) as BiomeConfig
    mutate(config)
    configText = `${JSON.stringify(config, null, 2)}\n`
  }
  const dir = await mkdtemp(join(tmpdir(), 'mt-biome-ignore-'))
  await writeFile(join(dir, 'biome.json'), configText)
  await mkdir(join(dir, PROBE_DIR), { recursive: true })
  await writeFile(join(dir, PROBE_FILE), UNFORMATTED_JSON)
  return dir
}

function runBiomeCi(dir: string): BiomeRun {
  const result = spawnSync(BIOME_BIN, ['ci', '.'], {
    cwd: dir,
    encoding: 'utf-8',
    env: { ...process.env, NO_COLOR: '1' },
  })
  return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` }
}

function dropMtTempGlob(config: BiomeConfig): void {
  config.files = {
    ...config.files,
    ignore: (config.files?.ignore ?? []).filter((pattern) => !pattern.includes('.mt-*')),
  }
}

describe('biome ignores leftover sample test temp dirs', () => {
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('passes the format gate with an unformatted mt.json under .mt-*', async () => {
    const dir = await probeProject()
    dirs.push(dir)
    const run = runBiomeCi(dir)
    expect(run.output).not.toContain(PROBE_DIR)
    expect(run.code).toBe(0)
  })

  it('fails the format gate once the .mt-* ignore glob is gone', async () => {
    const dir = await probeProject(dropMtTempGlob)
    dirs.push(dir)
    const run = runBiomeCi(dir)
    expect(run.output).toContain(PROBE_DIR)
    expect(run.code).not.toBe(0)
  })
})
