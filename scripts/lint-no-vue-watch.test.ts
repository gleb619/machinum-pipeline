import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type WatchBaseline,
  diffBaseline,
  extractScriptBlocks,
  findWatchSites,
} from './lint-no-vue-watch'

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

describe('diffBaseline', () => {
  const baseline: WatchBaseline = {
    version: 1,
    files: {
      'a.vue': { calls: 2, imports: 1 },
      'b.vue': { calls: 1, imports: 1 },
      'gone.vue': { calls: 1, imports: 1 },
    },
  }

  it('reports growth, new files, shrink and removal', () => {
    const diff = diffBaseline(baseline, {
      'a.vue': { calls: 3, imports: 1 },
      'b.vue': { calls: 0, imports: 0 },
      'new.vue': { calls: 1, imports: 1 },
    })
    expect(diff.grown.map((entry) => entry.file)).toEqual(['a.vue'])
    expect(diff.shrunk.map((entry) => entry.file)).toEqual(['b.vue'])
    expect(diff.added.map((entry) => entry.file)).toEqual(['new.vue'])
    expect(diff.removed.map((entry) => entry.file)).toEqual(['gone.vue'])
  })

  it('does not treat a new zero-count file as growth', () => {
    const diff = diffBaseline(baseline, { ...baseline.files, 'empty.ts': { calls: 0, imports: 0 } })
    expect(diff.added).toEqual([])
  })
})

describe('CLI ratchet', () => {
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
    write('src/a.vue', component("import { watch } from 'vue'\nwatch(x, fn)"))
    write(
      'baseline.json',
      JSON.stringify({ version: 1, files: { 'src/a.vue': { calls: 1, imports: 1 } } }),
    )
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('passes at baseline, fails on one new call, and --warn downgrades', () => {
    const ok = run(['src', '--baseline', 'baseline.json'], root)
    expect(ok).toMatchObject({ code: 0 })
    expect(ok.output).toContain('1 call(s), 1 import(s)')

    write('src/a.vue', component("import { watch } from 'vue'\nwatch(x, fn)\nwatch(y, fn)"))
    const grown = run(['src', '--baseline', 'baseline.json'], root)
    expect(grown.code).toBe(1)
    expect(grown.output).toContain('grew from 1 call(s), 1 import(s) to 2 call(s), 1 import(s)')

    expect(run(['src', '--baseline', 'baseline.json', '--warn'], root).code).toBe(0)
  }, 30_000)

  it('refuses to raise the baseline without --force and lowers it freely', () => {
    write('src/a.vue', component("import { watch } from 'vue'\nwatch(x, fn)\nwatch(y, fn)"))
    const refused = run(['src', '--baseline', 'baseline.json', '--update-baseline'], root)
    expect(refused.code).toBe(1)
    expect(refused.output).toContain('--force')

    expect(
      run(['src', '--baseline', 'baseline.json', '--update-baseline', '--force'], root).code,
    ).toBe(0)
    expect(JSON.parse(readFileSync(join(root, 'baseline.json'), 'utf8'))).toMatchObject({
      files: { 'src/a.vue': { calls: 2, imports: 1 } },
    })

    write('src/a.vue', component("import { ref } from 'vue'\nconst x = ref(0)"))
    expect(run(['src', '--baseline', 'baseline.json', '--update-baseline'], root).code).toBe(0)
    expect(JSON.parse(readFileSync(join(root, 'baseline.json'), 'utf8')).files).toEqual({})
  }, 30_000)

  it('warns about an unused pragma without failing', () => {
    write('src/a.vue', component('// vue-watch-allow: stale escape hatch\nconst x = 1'))
    write('baseline.json', JSON.stringify({ version: 1, files: {} }))
    const result = run(['src', '--baseline', 'baseline.json'], root)
    expect(result.code).toBe(0)
    expect(result.output).toContain('unused vue-watch-allow pragma')
  }, 30_000)
})
