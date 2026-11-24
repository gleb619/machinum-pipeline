<script setup lang="ts">
import { computed } from 'vue'
import { BUTTONS } from '../lib/contract'
import type { ToolbarTarget } from './types'

/**
 * Studio toolbar (layout.md §10.3).
 *
 * All six buttons render; a button is `disabled` (never hidden) when the active tab cannot act.
 * The buttons read the **active tab's** pipeline/run only — the target rule.
 */
const props = defineProps<{
  /** Active tab title / breadcrumb. */
  title: string
  /** The active tab's pipeline or run; `null` when the active tab has no target. */
  target: ToolbarTarget | null
}>()

const emit = defineEmits<{
  run: []
  pause: []
  resume: []
  stop: []
  'auto-layout': []
  save: []
}>()

const canRun = computed(() => props.target?.kind === 'pipeline')
const canPause = computed(() => props.target?.kind === 'run' && props.target.state === 'running')
const canResume = computed(() => props.target?.kind === 'run' && props.target.state === 'paused')
// Stop needs `POST /api/runs/:id/stop` (T270), Auto-layout needs the graph pane (T269) and
// Save needs a write API (v1.1): the buttons ship disabled, not hidden.
const canStop = computed(() => false)
const canAutoLayout = computed(() => false)
const canSave = computed(() => false)

const BASE =
  'rounded-md px-3 py-1 text-xs font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-40'
const GREEN = 'bg-green-400 text-gray-50 hover:opacity-90'
const YELLOW = 'bg-yellow-400 text-gray-50 hover:opacity-90'
const RED = 'bg-red-400 text-gray-50 hover:opacity-90'
const NEUTRAL = 'border border-gray-300 bg-gray-100 text-gray-700 hover:opacity-80'
</script>

<template>
  <header class="flex h-10 shrink-0 items-center gap-3 border-b border-gray-300 bg-gray-100 px-2">
    <div class="flex min-w-0 shrink items-center gap-2">
      <span class="font-serif text-lg font-semibold text-gray-900">Mt</span>
      <span v-if="title" class="truncate text-sm text-gray-600">&#9656; {{ title }}</span>
    </div>

    <div class="flex flex-1 items-center justify-center gap-2">
      <button
        type="button"
        :disabled="!canRun"
        :class="[BASE, GREEN]"
        @click="emit('run')"
      >
        {{ BUTTONS.run }}
      </button>
      <button
        type="button"
        :disabled="!canPause"
        :class="[BASE, YELLOW]"
        @click="emit('pause')"
      >
        {{ BUTTONS.pause }}
      </button>
      <button
        type="button"
        :disabled="!canResume"
        :class="[BASE, GREEN]"
        @click="emit('resume')"
      >
        {{ BUTTONS.resume }}
      </button>
      <button
        type="button"
        :disabled="!canStop"
        :class="[BASE, RED]"
        @click="emit('stop')"
      >
        {{ BUTTONS.stop }}
      </button>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        :disabled="!canAutoLayout"
        :class="[BASE, NEUTRAL]"
        @click="emit('auto-layout')"
      >
        {{ BUTTONS.autoLayout }}
      </button>
      <button
        type="button"
        :disabled="!canSave"
        :class="[BASE, NEUTRAL]"
        @click="emit('save')"
      >
        {{ BUTTONS.save }}
      </button>
    </div>
  </header>
</template>
