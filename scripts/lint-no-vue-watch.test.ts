import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractScriptBlocks, findWatchSites } from './lint-no-vue-watch'

const SCRIPT = join(__dirname, 'lint-no-vue-watch.ts')
const TSX = join(__dirname, '..', 'node_modules', '.bin', 'tsx')

function run(args: string[], cwd: string): { code: number; output: string } {
  const result = spawnSync(TSX, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
  return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` }
}

describe('extractScriptBlocks', () => {
  it('returns the body with its 1-based start line', () => {
    const source = [
      '<template>',
      '  <div />',
      '</template>',
      '',
      '<script setup lang="ts">',
      "import { ref } from 'vue'",
      'const x = ref(0)',
      '</script>',
    ].join('\n')
    const blocks = extractScriptBlocks(source)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.startLine).toBe(5)
    expect(blocks[0]?.code).toContain("import { ref } from 'vue'")
  })

  it('treats plain TS as one block at line 1', () => {
    expect(extractScriptBlocks("import { ref } from 'vue'\n")).toEqual([
      { code: "import { ref } from 'vue'\n", startLine: 1 },
    ])
  })
})

describe('findWatchSites', () => {
  it('maps SFC script lines back to the original file', () => {
    const source = [
      '<template>',
      '  <div />',
      '</template>',
      '',
      '<script setup lang="ts">',
      "import { watch } from 'vue'",
      'const x = ref(0)',
      'watch(x, () => {})',
      '</script>',
    ].join('\n')
    const sites = findWatchSites('A.vue', source)
    expect(sites).toHaveLength(1)
    expect(sites[0]).toMatchObject({ file: 'A.vue', line: 8, name: 'watch', binding: 'watch' })
  })

  it('detects aliases, watchEffect and namespace calls', () => {
    const alias = findWatchSites('a.ts', "import { watch as w } from 'vue'\nw(x, fn)\n")
    expect(alias[0]).toMatchObject({ line: 2, name: 'watch', binding: 'w' })
    const effect = findWatchSites('b.ts', "import { watchEffect } from 'vue'\nwatchEffect(fn)\n")
    expect(effect[0]).toMatchObject({ line: 2, name: 'watchEffect' })
    const namespace = findWatchSites('c.ts', "import * as vue from 'vue'\nvue.watch(x, fn)\n")
    expect(namespace[0]).toMatchObject({ line: 2, name: 'watch', binding: 'vue.watch' })
  })

  it('ignores non-Vue callables, comments and unrelated imports', () => {
    const source = [
      "import { ref } from 'vue'",
      'const obj = { watch: () => {} }',
      'obj.watch()',
      '// watch(x, fn) is only mentioned in a comment',
      'other.watch()',
    ].join('\n')
    expect(findWatchSites('d.ts', source)).toEqual([])
  })

  it('accepts a valid pragma on the same or the previous line', () => {
    const source = [
      "import { watch } from 'vue'",
      'watch(a, fn) // vue-watch-allow: syncs monaco editor state',
      '// vue-watch-allow: bridge async component ref',
      'watch(b, fn)',
    ].join('\n')
    const sites = findWatchSites('e.ts', source)
    expect(sites.map((site) => site.allowed)).toEqual([true, true])
    expect(sites.map((site) => site.pragmaLine)).toEqual([2, 3])
  })

  it('rejects an empty or short pragma reason', () => {
    const sites = findWatchSites(
      'f.ts',
      "import { watch } from 'vue'\nwatch(a) // vue-watch-allow: short\n",
    )
    expect(sites[0]?.allowed).toBe(false)
    expect(sites[0]?.pragmaIssue).toContain('at least 8')
  })
})

describe('CLI strict mode', () => {
  let root: string

  function write(rel: string, text: string): void {
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, text)
  }

  function component(body: string): string {
    return `<template>\n  <div />\n</template>\n\n<script setup lang="ts">\n${body}\n</script>\n`
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'lint-vue-watch-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('passes when every watch carries a valid pragma', () => {
    write(
      'src/a.vue',
      component(
        "import { watch } from 'vue'\n// vue-watch-allow: the editor handle is created on mount\nwatch(x, fn)",
      ),
    )
    const result = run(['src'], root)
    expect(result.code).toBe(0)
    expect(result.output).toContain('1 call(s), 1 import(s)')
    expect(result.output).toContain('0 error(s)')
  }, 30_000)

  it('fails on a bare watch and --warn downgrades it', () => {
    write('src/a.vue', component("import { watch } from 'vue'\nwatch(x, fn)"))
    const strict = run(['src'], root)
    expect(strict.code).toBe(1)
    expect(strict.output).toContain('watch is not allowed')

    expect(run(['src', '--warn'], root).code).toBe(0)
  }, 30_000)

  it('fails on an invalid (short) pragma reason', () => {
    write(
      'src/a.vue',
      component("import { watch } from 'vue'\n// vue-watch-allow: short\nwatch(x, fn)"),
    )
    const result = run(['src'], root)
    expect(result.code).toBe(1)
    expect(result.output).toContain('invalid pragma')
  }, 30_000)

  it('warns about an unused pragma without failing', () => {
    write('src/a.vue', component('// vue-watch-allow: stale escape hatch\nconst x = 1'))
    const result = run(['src'], root)
    expect(result.code).toBe(0)
    expect(result.output).toContain('unused vue-watch-allow pragma')
  }, 30_000)

  it('fails a new watch added to a previously clean file', () => {
    write('src/a.vue', component('const x = 1'))
    expect(run(['src'], root).code).toBe(0)

    write('src/a.vue', component("import { watch } from 'vue'\nwatch(x, fn)"))
    expect(run(['src'], root).code).toBe(1)
  }, 30_000)
})
