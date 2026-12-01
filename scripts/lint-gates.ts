#!/usr/bin/env tsx
/**
 * Aggregate lint runner (`pnpm lint`).
 *
 * A plain `a && b && c` chain reports only the first red gate: a Biome error stopped the
 * run before `lint:vue-watch` / `lint:size` ever executed, so baseline drift landed on
 * `main` masked by that early exit (T488/T492). This runner flattens `package.json`'s
 * `lint:chain` into leaf commands, runs every one of them, and exits 1 only after printing
 * all failures.
 *
 * `lint:chain` stays the single source of truth: each `&&` part is split and a part that is
 * only `pnpm <script>` expands into that script's own leaves, so adding a gate to `lint:md`
 * or `lint:size` needs no change here.
 *
 * Usage: tsx scripts/lint-gates.ts [--list]
 *   --list  print the flattened gates (script + command, tab-separated) and exit 0
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** One command of the lint chain, tagged with the `package.json` script that owns it. */
export interface Gate {
  script: string
  command: string
}

/** Outcome of one gate run. `signal` is set only when the process was killed. */
export interface GateOutcome {
  code: number
  ms: number
  signal?: string
}

export interface GateResult extends Gate {
  outcome: GateOutcome
  ok: boolean
}

/** Runs one gate and reports its outcome; injectable so tests need no real toolchain. */
export type GateRunner = (gate: Gate) => GateOutcome

interface RootPackageJson {
  scripts?: Record<string, string>
}

/** A command that is only a pnpm script call (`pnpm lint:md`, `pnpm --filter=x run y`). */
const PNPM_SCRIPT = /^pnpm(?:\s+--\S+)*\s+(?:run\s+)?([\w:.-]+)$/

/** package.json script holding the gate chain this runner flattens. */
const CHAIN_SCRIPT = 'lint:chain'

/** A chain that points back at this runner would fork itself instead of listing gates. */
const SELF = /lint-gates\.ts/

/** Split a shell command on top-level `&&`, keeping separators inside quotes intact. */
export function splitChain(command: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote: string | null = null
  for (let i = 0; i < command.length; i++) {
    const ch = command[i] ?? ''
    if (quote !== null) {
      current += ch
      if (ch === '\\' && quote !== "'") current += command[++i] ?? ''
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '\\' && command[i + 1] !== undefined) {
      current += ch + (command[++i] ?? '')
      continue
    }
    if (ch === '&' && command[i + 1] === '&') {
      parts.push(current)
      current = ''
      i++
      continue
    }
    current += ch
  }
  parts.push(current)
  return parts.map((part) => part.trim()).filter((part) => part.length > 0)
}

/**
 * Flatten `scripts[name]` into the leaf commands of its `&&` chain, depth-first: a part that
 * is just `pnpm <script>` expands into that script's own leaves instead of becoming a gate,
 * so a red sub-chain cannot hide the commands after it either.
 */
export function flattenGates(scripts: Record<string, string>, name = CHAIN_SCRIPT): Gate[] {
  const gates: Gate[] = []
  const walk = (script: string, stack: string[]): void => {
    const command = scripts[script]
    if (command === undefined) throw new Error(`package.json has no script '${script}'`)
    for (const part of splitChain(command)) {
      const nested = part.match(PNPM_SCRIPT)?.[1]
      if (nested !== undefined && nested in scripts && !stack.includes(nested)) {
        walk(nested, [...stack, nested])
      } else {
        if (SELF.test(part)) throw new Error(`'${script}' must not invoke the runner: ${part}`)
        gates.push({ script, command: part })
      }
    }
  }
  walk(name, [name])
  return gates
}

/** Root `package.json` scripts map. */
export function readScripts(dir = rootDir): Record<string, string> {
  const raw = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as RootPackageJson
  return raw.scripts ?? {}
}

/** Run a gate in its own shell, inheriting stdio so its diagnostics reach the console. */
export function spawnGate(gate: Gate): GateOutcome {
  const start = Date.now()
  const result = spawnSync(gate.command, {
    cwd: rootDir,
    shell: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: `${join(rootDir, 'node_modules', '.bin')}:${process.env.PATH ?? ''}`,
    },
  })
  const ms = Date.now() - start
  if (result.error) {
    console.error(`lint-gates: cannot run '${gate.command}': ${result.error.message}`)
    return { code: 1, ms }
  }
  return { code: result.status ?? 1, ms, ...(result.signal ? { signal: result.signal } : {}) }
}

/** Runs every gate (no short-circuit) and prints a per-gate trace; order preserved. */
export function runGates(gates: Gate[], run: GateRunner = spawnGate): GateResult[] {
  return gates.map((gate, index) => {
    const label = `[${index + 1}/${gates.length}] ${gate.script} :: ${gate.command}`
    console.log(`lint-gates: >>> ${label}`)
    const outcome = run(gate)
    const ok = outcome.code === 0
    const status = ok
      ? `ok (${outcome.ms}ms)`
      : `FAIL exit=${outcome.code}${outcome.signal ? ` signal=${outcome.signal}` : ''} (${outcome.ms}ms)`
    console.log(`lint-gates: <<< ${label} ${status}`)
    return { ...gate, outcome, ok }
  })
}

/** Summary line + process exit code: green only when every gate passed. */
export function report(results: GateResult[], totalMs: number): number {
  const failed = results.filter((result) => !result.ok)
  const line =
    `lint-gates: ${results.length - failed.length} ok, ${failed.length} FAILED ` +
    `of ${results.length} total=${Math.round(totalMs / 1000)}s`
  if (failed.length === 0) {
    console.log(`${line} RESULT=GREEN`)
    return 0
  }
  console.error(`${line} RESULT=RED`)
  for (const gate of failed) console.error(`lint-gates: failed gate: ${gate.command}`)
  return 1
}

function main(): void {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: tsx scripts/lint-gates.ts [--list]')
    process.exit(0)
  }
  const gates = flattenGates(readScripts())
  if (args.includes('--list')) {
    for (const gate of gates) console.log(`${gate.script}\t${gate.command}`)
    process.exit(0)
  }
  if (args.length > 0) {
    console.error(`lint-gates: unknown arg: ${args[0]}`)
    process.exit(2)
  }
  const start = Date.now()
  process.exit(report(runGates(gates), Date.now() - start))
}

const invokedAsScript = process.argv[1]?.endsWith('lint-gates.ts') ?? false
if (invokedAsScript) main()
