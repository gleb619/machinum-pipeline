<script setup lang="ts">
import type { DiffHunk } from '../lib/history-api'

/**
 * Unified-diff hunk renderer shared by the history tabs (git and snapshots); kept generic so
 * run/replay diffs can reuse it later. Renders the server hunk shape (`DiffHunk[]`), with a
 * banner when the server truncated the diff or refused it as too large.
 */

interface Props {
  hunks: DiffHunk[]
  stats: { added: number; removed: number }
  truncated?: boolean
  tooLarge?: boolean
}

defineProps<Props>()

const SIGNS: Record<'ctx' | 'add' | 'del', string> = { ctx: ' ', add: '+', del: '-' }

// biome-ignore lint/correctness/noUnusedVariables: used in template
function sign(kind: 'ctx' | 'add' | 'del'): string {
  return SIGNS[kind]
}
</script>

<template>
  <div data-testid="diff-view" class="min-w-0">
    <div
      v-if="tooLarge"
      data-testid="diff-too-large"
      class="mb-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-700"
    >
      This diff is too large to render.
    </div>
    <div
      v-else-if="truncated"
      data-testid="diff-truncated"
      class="mb-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-700"
    >
      Diff truncated &mdash; showing only the first hunks.
    </div>

    <p class="mb-1 text-[11px] text-gray-500">
      <span class="text-green-700">+{{ stats.added }}</span>
      <span class="ml-1 text-red-700">&minus;{{ stats.removed }}</span>
    </p>

    <div class="overflow-x-auto rounded border border-gray-200 bg-white font-mono text-[11px] leading-4">
      <div v-for="(hunk, hunkIndex) in hunks" :key="hunkIndex">
        <div class="bg-gray-100 px-2 py-0.5 text-gray-500 whitespace-pre">{{ hunk.header }}</div>
        <div
          v-for="(line, lineIndex) in hunk.lines"
          :key="lineIndex"
          :data-kind="line.kind"
          class="flex min-w-max"
          :class="{
            'diff-add bg-green-50 text-green-800': line.kind === 'add',
            'diff-del bg-red-50 text-red-800': line.kind === 'del',
            'diff-ctx text-gray-700': line.kind === 'ctx',
          }"
        >
          <span class="w-10 shrink-0 select-none border-r border-gray-200 px-1 text-right text-gray-400">{{
            line.oldLine ?? ''
          }}</span>
          <span class="w-10 shrink-0 select-none border-r border-gray-200 px-1 text-right text-gray-400">{{
            line.newLine ?? ''
          }}</span>
          <span class="w-4 shrink-0 select-none px-1 text-gray-400">{{ sign(line.kind) }}</span>
          <span class="whitespace-pre pr-2">{{ line.text }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
