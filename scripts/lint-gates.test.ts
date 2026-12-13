import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type Gate,
  type GateOutcome,
  flattenGates,
  readScripts,
  report,
  runGates,
  splitChain,
} from './lint-gates'

const rootDir = resolve(import.meta.dirname, '..')
const SCRIPT = join(rootDir, 'scripts', 'lint-gates.ts')
const TSX = join(rootDir, 'node_modules', '.bin', 'tsx')

function gates(...commands: string[]): Gate[] {
  return commands.map((command) => ({ script: 'lint', command }))
}

function outcome(code: number, ms = 1): GateOutcome {
  return { code, ms }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('splitChain', () => {
  it('splits top-level && into parts', () => {
    expect(splitChain('a && b&&c')).toEqual(['a', 'b', 'c'])
  })

  it('keeps && inside quotes', () => {
    expect(splitChain('sh -c "x && y" && z')).toEqual(['sh -c "x && y"', 'z'])
    expect(splitChain("echo 'a && b' && c")).toEqual(["echo 'a && b'", 'c'])
  })

  it('keeps an escaped quote inside its string and drops empty parts', () => {
    expect(splitChain('echo "a\\" b" && c')).toEqual(['echo "a\\" b"', 'c'])
    expect(splitChain(' && ')).toEqual([])
  })
})

describe('flattenGates', () => {
  const scripts = {
    lint: 'biome check . && pnpm lint:md && pnpm lint:vue-watch',
    'lint:md': 'markdownlint-cli2 --config a.jsonc && tsx mermaid.ts',
    'lint:vue-watch': 'tsx no-vue-watch.ts',
  }

  it('expands nested pnpm script steps into their leaves, in order', () => {
    expect(flattenGates(scripts, 'lint').map((gate) => gate.command)).toEqual([
      'biome check .',
      'markdownlint-cli2 --config a.jsonc',
      'tsx mermaid.ts',
      'tsx no-vue-watch.ts',
    ])
  })

  it('tags each leaf with the script that owns it', () => {
    expect(flattenGates(scripts, 'lint')[1]?.script).toBe('lint:md')
  })

  it('keeps non-script pnpm calls and unknown scripts as leaves', () => {
    const withExec = { lint: 'pnpm exec biome check . && pnpm --filter=@mt/tools run test:gpu' }
    expect(flattenGates(withExec, 'lint').map((gate) => gate.command)).toEqual([
      'pnpm exec biome check .',
      'pnpm --filter=@mt/tools run test:gpu',
    ])
  })

  it('stops expanding on a cycle instead of looping forever', () => {
    const cyclic = { lint: 'a && pnpm other', other: 'b && pnpm lint' }
    expect(flattenGates(cyclic, 'lint').map((gate) => gate.command)).toEqual([
      'a',
      'b',
      'pnpm lint',
    ])
  })

  it('throws for a script that package.json does not define', () => {
    expect(() => flattenGates({}, 'lint')).toThrow("no script 'lint'")
  })

  it('refuses a chain that invokes the runner itself', () => {
    expect(() => flattenGates({ 'lint:chain': 'a && tsx scripts/lint-gates.ts' })).toThrow(
      'must not invoke the runner',
    )
  })
})

describe('lint chain leaves', () => {
  const leaves = flattenGates(readScripts())

  it('covers every gate of the old && chain', () => {
    const commands = leaves.map((gate) => gate.command)
    expect(commands).toEqual([
      'biome check .',
      'markdownlint-cli2 --config .markdownlint-cli2.jsonc',
      'markdownlint-cli2 --config .markdownlint-cli2.reports.jsonc',
      'tsx scripts/lint-mermaid.ts',
      'tsx scripts/lint-file-size.ts --kind md',
      'tsx scripts/lint-file-size.ts --kind ts',
      'vitest run scripts/package-ownership.test.ts scripts/constants-ownership.test.ts',
      'tsx scripts/lint-no-vue-watch.ts',
      'tsx scripts/check-components-bundle.ts',
    ])
  })

  it('holds no chain operator, so no gate can hide the next one', () => {
    expect(leaves.filter((gate) => gate.command.includes('&&'))).toEqual([])
  })

  it('runs the gates that the short-circuit used to mask', () => {
    const commands = leaves.map((gate) => gate.command)
    expect(commands.some((c) => c.includes('lint-no-vue-watch'))).toBe(true)
    expect(commands.some((c) => c.includes('lint-file-size'))).toBe(true)
  })
})

describe('runGates', () => {
  it('runs every gate even after the first one fails', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const seen: string[] = []
    const results = runGates(gates('first', 'second', 'third'), (gate) => {
      seen.push(gate.command)
      return outcome(gate.command === 'first' ? 1 : 0)
    })
    expect(seen).toEqual(['first', 'second', 'third'])
    expect(results.map((result) => result.ok)).toEqual([false, true, true])
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('FAIL exit=1'))
  })

  it('reports a killed gate with its signal', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const results = runGates(gates('boom'), () => ({ code: 1, ms: 2, signal: 'SIGKILL' }))
    expect(report(results, 2)).toBe(1)
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('RESULT=RED'))
  })

  it('fails the run when any gate is red and passes when all are green', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = runGates(gates('a', 'b'), (gate) => outcome(gate.command === 'b' ? 1 : 0))
    expect(report(failing, 1000)).toBe(1)
    expect(err).toHaveBeenCalledWith(expect.stringContaining('1 ok, 1 FAILED of 2 total=1s'))
    expect(err).toHaveBeenCalledWith(expect.stringContaining('failed gate: b'))
    const passing = runGates(gates('a'), () => outcome(0))
    expect(report(passing, 500)).toBe(0)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('RESULT=GREEN'))
  })
})

describe('lint-gates.ts cli', () => {
  it('lists the flattened gates without running them', () => {
    const stdout = execFileSync(TSX, [SCRIPT, '--list'], {
      cwd: rootDir,
      encoding: 'utf8',
    })
    const lines = stdout.trim().split('\n')
    expect(lines).toHaveLength(9)
    expect(lines[0]).toBe('lint:chain\tbiome check .')
    expect(lines.at(-1)).toBe('lint:bundle\ttsx scripts/check-components-bundle.ts')
  })

  it('routes pnpm lint through the runner instead of a raw && chain', () => {
    expect(readScripts().lint).toBe('tsx scripts/lint-gates.ts')
  })

  it('rejects an unknown arg', () => {
    try {
      execFileSync(TSX, [SCRIPT, '--nope'], { cwd: rootDir, encoding: 'utf8', stdio: 'pipe' })
      expect.unreachable('unknown arg must not exit 0')
    } catch (error) {
      expect((error as { status?: number }).status).toBe(2)
    }
  })
})
