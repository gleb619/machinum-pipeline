<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { stateColor, stateLabel } from '../lib/contract'
import { type TabRef, viewNameFromId } from '../workspace/routes'
import { ICONS, type IconName } from './icons'
import type { TabMenuAction } from './types'
import { VIEW_ICONS } from './view-icons'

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
  /** Tab ids with unsaved changes; the strip never owns that state. */
  dirtyIds?: string[]
}>()

const emit = defineEmits<{
  activate: [id: string]
  close: [id: string]
  'menu-action': [action: TabMenuAction]
  reorder: [ids: string[]]
}>()

const menuOpen = ref(false)
const draggingId = ref<string | null>(null)
const dropTargetId = ref<string | null>(null)
const scroller = ref<HTMLDivElement | null>(null)

const activeIndex = computed(() => props.tabs.findIndex((tab) => tab.id === props.activeId))

// biome-ignore lint/correctness/noUnusedVariables: used in template
const canActivatePrevious = computed(() => activeIndex.value > 0)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canActivateNext = computed(
  () => activeIndex.value >= 0 && activeIndex.value < props.tabs.length - 1,
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const MENU_ACTIONS: ReadonlyArray<{ action: TabMenuAction; label: string }> = [
  { action: 'close-others', label: 'Close others' },
  { action: 'close-left', label: 'Close to the left' },
  { action: 'close-right', label: 'Close to the right' },
  { action: 'close-all', label: 'Close all' },
]

const badges = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const tab of props.tabs) {
    if (!tab.id.startsWith('run:')) continue
    const state = props.runStates?.[tab.id.slice('run:'.length)]
    if (state) map[tab.id] = state
  }
  return map
})

/** Stable `data-testid` fragment: `view:pipelines` → `view-pipelines`. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function testId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function iconOf(tab: TabRef): IconName {
  if (tab.id.startsWith('pipeline:')) return 'document'
  if (tab.id.startsWith('run:')) return 'run'
  const view = viewNameFromId(tab.id)
  return view ? VIEW_ICONS[view] : 'list'
}

function isActive(tab: TabRef): boolean {
  return tab.id === props.activeId
}

function isDirty(tab: TabRef): boolean {
  return props.dirtyIds?.includes(tab.id) ?? false
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function activateNeighbor(offset: number): void {
  const target = props.tabs[activeIndex.value + offset]
  if (target) emit('activate', target.id)
}

/** Keep the active tab visible without reintroducing a native scrollbar. */
function scrollActiveIntoView(): void {
  const active = scroller.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

watch(
  () => props.activeId,
  () => scrollActiveIntoView(),
  { flush: 'post' },
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function badgeState(tab: TabRef): string {
  return badges.value[tab.id] ?? ''
}

/** The close `×` shows on hover, except on the active tab where it is always visible. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function closeClass(tab: TabRef): string {
  if (isActive(tab)) return 'opacity-100'
  if (isDirty(tab)) return 'hidden opacity-0 group-hover:block group-hover:opacity-100'
  return 'opacity-0 group-hover:opacity-100'
}

/** Inactive dirty tabs show the dot instead of the close glyph until hover. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function dirtyDotClass(tab: TabRef): string {
  return isActive(tab) ? '' : 'group-hover:hidden'
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function activateFromMenu(id: string): void {
  menuOpen.value = false
  emit('activate', id)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function chooseMenuAction(action: TabMenuAction): void {
  menuOpen.value = false
  emit('menu-action', action)
}

/** Drop moves the dragged tab to the target's original index. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function dropOn(targetId: string): void {
  const sourceId = draggingId.value
  draggingId.value = null
  dropTargetId.value = null
  if (!sourceId || sourceId === targetId) return

  const ids = props.tabs.map((tab) => tab.id)
  const from = ids.indexOf(sourceId)
  const to = ids.indexOf(targetId)
  if (from === -1 || to === -1) return

  const [moved] = ids.splice(from, 1)
  if (!moved) return
  ids.splice(to, 0, moved)
  emit('reorder', ids)
}
</script>

<template>
  <div
    data-testid="tabstrip"
    class="flex h-8 shrink-0 items-stretch border-b border-gray-300 bg-gray-100"
  >
    <div
      ref="scroller"
      role="tablist"
      aria-label="Workspace tabs"
      data-testid="tabstrip-tabs"
      class="scrollbar-none flex min-w-0 flex-1 items-stretch overflow-x-auto"
    >
      <div
        v-for="tab in tabs"
        :key="tab.id"
        role="tab"
        :data-testid="`tabstrip-tab-${testId(tab.id)}`"
        :aria-selected="isActive(tab)"
        :tabindex="isActive(tab) ? 0 : -1"
        :title="tab.title"
        draggable="true"
        :data-tab-id="tab.id"
        class="group relative flex min-w-[80px] max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-gray-300 px-2 text-xs"
        :class="[
          isActive(tab)
            ? 'bg-gray-100 text-gray-900'
            : 'text-gray-600 hover:text-gray-800',
          draggingId === tab.id ? 'opacity-60' : '',
          dropTargetId === tab.id && draggingId !== null && draggingId !== tab.id
            ? 'ring-1 ring-inset ring-blue-400'
            : '',
        ]"
        @click="emit('activate', tab.id)"
        @keydown.enter.prevent="emit('activate', tab.id)"
        @keydown.space.prevent="emit('activate', tab.id)"
        @mousedown.middle.prevent="emit('close', tab.id)"
        @dragstart="draggingId = tab.id"
        @dragover.prevent="dropTargetId = tab.id"
        @dragleave="dropTargetId = null"
        @drop.stop.prevent="dropOn(tab.id)"
        @dragend="draggingId = null"
      >
        <span
          v-if="isActive(tab)"
          aria-hidden="true"
          class="absolute inset-x-0 top-0 h-0.5 bg-blue-400"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3 w-3 shrink-0"
        >
          <path v-for="d in ICONS[iconOf(tab)]" :key="d" :d="d" />
        </svg>
        <span class="min-w-0 truncate" :class="tab.preview ? 'italic' : ''">{{ tab.title }}</span>
        <span
          v-if="badgeState(tab)"
          class="shrink-0 text-[10px] font-medium uppercase"
          :class="stateColor(badgeState(tab))"
        >
          {{ stateLabel(badgeState(tab)) }}
        </span>
        <slot name="dirty" :tab="tab" />
        <span
          v-if="isDirty(tab)"
          :data-testid="`tabstrip-dirty-${testId(tab.id)}`"
          aria-label="Unsaved changes"
          class="ml-auto shrink-0 text-[10px] leading-none text-amber-500"
          :class="dirtyDotClass(tab)"
        >
          &#9679;
        </span>
        <button
          type="button"
          :data-testid="`tabstrip-close-${testId(tab.id)}`"
          class="ml-auto shrink-0 px-1 leading-none transition-opacity"
          :class="closeClass(tab)"
          :aria-label="`Close ${tab.title}`"
          @click.stop="emit('close', tab.id)"
        >
          &times;
        </button>
      </div>
    </div>

    <div class="flex shrink-0 items-stretch border-l border-gray-300">
      <button
        type="button"
        aria-label="Previous tab"
        data-testid="tabstrip-nav-left"
        :disabled="!canActivatePrevious"
        class="flex h-8 w-7 items-center justify-center text-gray-600 hover:text-gray-900 disabled:cursor-default disabled:text-gray-400 disabled:hover:text-gray-400"
        @click="activateNeighbor(-1)"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.chevronLeft" :key="d" :d="d" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Next tab"
        data-testid="tabstrip-nav-right"
        :disabled="!canActivateNext"
        class="flex h-8 w-7 items-center justify-center text-gray-600 hover:text-gray-900 disabled:cursor-default disabled:text-gray-400 disabled:hover:text-gray-400"
        @click="activateNeighbor(1)"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-3.5 w-3.5"
        >
          <path v-for="d in ICONS.chevronRight" :key="d" :d="d" />
        </svg>
      </button>
    </div>

    <div class="relative shrink-0 border-l border-gray-300">
      <button
        type="button"
        aria-label="All tabs"
        aria-haspopup="menu"
        data-tooltip="All tabs"
        data-tooltip-align="end"
        :aria-expanded="menuOpen"
        data-testid="tabstrip-menu-button"
        class="flex h-8 w-7 items-center justify-center text-gray-600 hover:text-gray-900"
        @click="menuOpen = !menuOpen"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-4 w-4"
        >
          <path v-for="d in ICONS.tabs" :key="d" :d="d" />
        </svg>
      </button>
      <ul
        v-if="menuOpen"
        role="menu"
        aria-label="All tabs"
        data-testid="tabstrip-menu"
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
        <li role="separator" class="my-1 border-t border-gray-300" />
        <li v-for="entry in MENU_ACTIONS" :key="entry.action" role="none">
          <button
            type="button"
            role="menuitem"
            :data-testid="`tabstrip-menu-${entry.action}`"
            class="block w-full px-3 py-1 text-left text-gray-700 hover:bg-gray-100"
            @click="chooseMenuAction(entry.action)"
          >
            {{ entry.label }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
