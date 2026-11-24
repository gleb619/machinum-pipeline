<script setup lang="ts">
import { computed, ref } from 'vue'
import { stateColor, stateLabel } from '../lib/contract'
import type { TabRef } from '../workspace/routes'

/**
 * Workspace tab strip (layout.md §10.9 "Web: tab strip").
 *
 * One strip per window: the tabs of the shared workspace store, in open order. A `run:` tab
 * carries the §5 state badge of its run; a preview tab shows an italic title.
 */
const props = defineProps<{
  tabs: TabRef[]
  activeId: string
  /** Run id → state, for the §5 badge on `run:` tabs. */
  runStates?: Record<string, string>
}>()

const emit = defineEmits<{
  activate: [id: string]
  close: [id: string]
}>()

const menuOpen = ref(false)

const ICON_VIEW = '▤'
const ICON_PIPELINE = '≡'
const ICON_RUN = '▷'

const badges = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const tab of props.tabs) {
    if (!tab.id.startsWith('run:')) continue
    const state = props.runStates?.[tab.id.slice('run:'.length)]
    if (state) map[tab.id] = state
  }
  return map
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function iconOf(tab: TabRef): string {
  if (tab.id.startsWith('pipeline:')) return ICON_PIPELINE
  if (tab.id.startsWith('run:')) return ICON_RUN
  return ICON_VIEW
}

function isActive(tab: TabRef): boolean {
  return tab.id === props.activeId
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function badgeState(tab: TabRef): string {
  return badges.value[tab.id] ?? ''
}

/** The close `×` shows on hover, except on the active tab where it is always visible. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function closeClass(tab: TabRef): string {
  return isActive(tab) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function activateFromMenu(id: string): void {
  menuOpen.value = false
  emit('activate', id)
}
</script>

<template>
  <div class="flex h-8 shrink-0 items-stretch border-b border-gray-300 bg-gray-100">
    <div
      role="tablist"
      aria-label="Workspace tabs"
      class="flex min-w-0 flex-1 items-stretch overflow-x-auto"
    >
      <div
        v-for="tab in tabs"
        :key="tab.id"
        role="tab"
        :aria-selected="isActive(tab)"
        :tabindex="isActive(tab) ? 0 : -1"
        :title="tab.title"
        class="group relative flex min-w-[80px] max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-gray-300 px-2 text-xs"
        :class="
          isActive(tab)
            ? 'bg-gray-100 text-gray-900'
            : 'text-gray-600 hover:text-gray-800'
        "
        @click="emit('activate', tab.id)"
        @keydown.enter.prevent="emit('activate', tab.id)"
        @keydown.space.prevent="emit('activate', tab.id)"
        @mousedown.middle.prevent="emit('close', tab.id)"
      >
        <span
          v-if="isActive(tab)"
          aria-hidden="true"
          class="absolute inset-x-0 top-0 h-0.5 bg-blue-400"
        />
        <span aria-hidden="true" class="shrink-0">{{ iconOf(tab) }}</span>
        <span class="min-w-0 truncate" :class="tab.preview ? 'italic' : ''">{{ tab.title }}</span>
        <span
          v-if="badgeState(tab)"
          class="shrink-0 text-[10px] font-medium uppercase"
          :class="stateColor(badgeState(tab))"
        >
          {{ stateLabel(badgeState(tab)) }}
        </span>
        <slot name="dirty" :tab="tab" />
        <button
          type="button"
          class="ml-auto shrink-0 px-1 leading-none transition-opacity"
          :class="closeClass(tab)"
          :aria-label="`Close ${tab.title}`"
          @click.stop="emit('close', tab.id)"
        >
          &times;
        </button>
      </div>
    </div>

    <div class="relative shrink-0 border-l border-gray-300">
      <button
        type="button"
        aria-label="All tabs"
        aria-haspopup="menu"
        :aria-expanded="menuOpen"
        class="flex h-8 w-7 items-center justify-center text-gray-600 hover:text-gray-900"
        @click="menuOpen = !menuOpen"
      >
        &#8964;
      </button>
      <ul
        v-if="menuOpen"
        role="menu"
        aria-label="All tabs"
        class="absolute right-0 top-8 z-20 min-w-[180px] rounded-md border border-gray-300 bg-gray-50 py-1 text-xs shadow-md"
      >
        <li v-for="tab in tabs" :key="tab.id" role="none">
          <button
            type="button"
            role="menuitem"
            class="block w-full px-3 py-1 text-left text-gray-700 hover:bg-gray-100"
            @click="activateFromMenu(tab.id)"
          >
            {{ tab.title }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
