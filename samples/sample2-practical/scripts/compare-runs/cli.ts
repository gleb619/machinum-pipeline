import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { ROOT } from '../../lib/llm.js'
import { compareRuns } from './compare.js'
import type { CliArgs } from './types.js'

function parseArgs(argv: string[]): CliArgs {
  const positional: string[] = []
  let out: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) break
    if (arg === '--out') out = argv[++i]
    else positional.push(arg)
  }
  return {
    a: positional[0] ?? '',
    b: positional[1] ?? '',
    ...(out !== undefined ? { out } : {}),
  }
}

/** Run the `compare` CLI; resolves to the process exit code. */
export async function runCli(argv: string[]): Promise<number> {
  try {
    const args = parseArgs(argv)
    if (!args.a || !args.b) {
      console.error('usage: tsx scripts/compare-runs.ts <labelA> <labelB> [--out <path>]')
      return 2
    }
    const out = resolve(args.out ?? join(ROOT, 'reports', `compare-${args.a}-vs-${args.b}.md`))
    const result = await compareRuns({
      a: resolve(ROOT, 'runs', args.a),
      b: resolve(ROOT, 'runs', args.b),
    })
    await mkdir(dirname(out), { recursive: true })
    await writeFile(out, result.markdown, 'utf-8')
    console.log(`report: ${out}`)
    return result.defects.total > 0 ? 1 : 0
  } catch (err) {
    console.error(`compare: ${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
}
