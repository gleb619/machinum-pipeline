<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useDrawerSize } from '../lib/drawer-size'
import { ICONS } from '../shell/icons'
import DrawerSizeToggle from './DrawerSizeToggle.vue'

/**
 * Project-history entry for the navbar (layout.md §10.3).
 *
 * Stub shell for T452 (git-backed history) and T454 (`.history` snapshot fallback). The trigger
 * sits immediately left of the notification bell and opens a right drawer with two tabs; both
 * bodies are placeholders that name the task which fills them (T455 is the drawer UI itself).
 *
 * No network calls: the drawer only renders the stub copy, so it is safe to open offline and in
 * a project that is neither a git repo nor has snapshots yet.
 */

type HistoryTab = 'git' | 'snapshots'

const open = ref(false)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('history')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tab = ref<HistoryTab>('git')

// biome-ignore lint/correctness/noUnusedVariables: used in template
const TABS: ReadonlyArray<{ id: HistoryTab; label: string; task: string; note: string }> = [
  {
    id: 'git',
    label: 'Git',
    task: 'T452',
    note: 'Commits, per-file diffs and branches read from the project repository (read-only).',
  },
  {
    id: 'snapshots',
    label: 'Snapshots',
    task: 'T454',
    note: 'Content-addressed copies of files written through mt, for projects without git.',
  },
]

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggle(): void {
  open.value = !open.value
}

function close(): void {
  open.value = false
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) close()
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div>
    <button
      type="button"
      data-testid="history-button"
      aria-haspopup="dialog"
      :aria-expanded="open"
      aria-controls="history-drawer"
      aria-label="Project history"
      title="Project history"
      data-tooltip="Project history"
      data-tooltip-align="end"
      class="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-300 bg-gray-100 text-gray-600 transition-opacity hover:opacity-80"
      @click="toggle"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-4 w-4"
      >
        <path v-for="d in ICONS.history" :key="d" :d="d" />
      </svg>
    </button>

    <div v-if="open">
      <div
        data-testid="history-drawer-backdrop"
        class="fixed inset-0 z-30 bg-gray-900/20"
        aria-hidden="true"
        @click="close"
      />

      <aside
        id="history-drawer"
        data-testid="history-drawer"
        role="dialog"
        aria-modal="false"
        aria-label="Project history"
        class="fixed inset-y-0 right-0 z-40 flex flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
        :class="widthClass"
      >
        <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
          <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">History</span>
          <div class="flex shrink-0 items-center gap-1">
            <DrawerSizeToggle :size="size" @update:size="setSize" />
            <button
              type="button"
              data-testid="history-drawer-close"
              aria-label="Close project history"
              title="Close (Esc)"
              class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              @click="close"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
        </header>

        <div
          data-testid="history-tabs"
          role="tablist"
          aria-label="History source"
          class="flex shrink-0 items-center gap-1 border-b border-gray-200 px-3 py-1.5"
        >
          <button
            v-for="entry in TABS"
            :key="entry.id"
            type="button"
            role="tab"
            :id="`history-tab-${entry.id}`"
            :data-testid="`history-tab-${entry.id}`"
            :aria-selected="tab === entry.id"
            :aria-controls="`history-panel-${entry.id}`"
            class="rounded px-2 py-1 text-[11px] font-medium transition-colors"
            :class="
              tab === entry.id
                ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-300'
                : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
            "
            @click="tab = entry.id"
          >
            {{ entry.label }}
          </button>
        </div>

        <div data-testid="history-panel" class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div
            v-for="entry in TABS"
            v-show="tab === entry.id"
            :key="entry.id"
            :id="`history-panel-${entry.id}`"
            role="tabpanel"
            :aria-labelledby="`history-tab-${entry.id}`"
          >
            <div
              :data-testid="`history-${entry.id}-stub`"
              class="rounded border border-dashed border-gray-300 bg-white px-3 py-3"
            >
              <p class="text-xs text-gray-600">{{ entry.note }}</p>
              <p class="mt-2 flex items-center gap-2 text-[11px] text-gray-500">
                <span
                  :data-testid="`history-${entry.id}-task`"
                  class="rounded-full bg-gray-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-gray-600 ring-1 ring-gray-300"
                  >Will be done in {{ entry.task }}</span
                >
                <span>Design only for now &mdash; no data is read.</span>
              </p>
            </div>
          </div>

          <p data-testid="history-ui-task" class="mt-3 text-[11px] text-gray-400">
            Drawer shell: T455.
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>
