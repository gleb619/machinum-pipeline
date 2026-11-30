<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useDrawerSize } from '../lib/drawer-size'
import {
  type HistoryStatus,
  type HistoryStatusAvailable,
  fetchHistoryStatus,
} from '../lib/history-api'
import { onHistoryDrawerToggle } from '../lib/history-drawer-bus'
import { ICONS } from '../shell/icons'
import DrawerSizeToggle from './DrawerSizeToggle.vue'
import HistoryGitPanel from './HistoryGitPanel.vue'
import HistorySnapshotsPanel from './HistorySnapshotsPanel.vue'

/**
 * Project-history drawer (layout.md §10.3, T455) over the T452 (git) and T454 (snapshot)
 * endpoints. No network request until the drawer first opens; the first open fetches
 * `/api/history/status` once and picks the default tab from it. Requests are cached per drawer
 * session (tabs do not refetch when revisited); closing the drawer aborts in-flight requests.
 *
 * Servers without the endpoints answer 404, which the client maps to an "unavailable" result:
 * the drawer then shows a single empty panel naming the reason instead of failing.
 */

type HistoryTab = 'git' | 'snapshots'

// biome-ignore lint/correctness/noUnusedVariables: used in template
const props = defineProps<{
  /** Active pipeline tab's declared path; `null` falls back to whole-project history. */
  declared?: string | null
}>()

const open = ref(false)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('history')
const tab = ref<HistoryTab>('git')
const status = ref<HistoryStatus | null>(null)
const statusError = ref<string | null>(null)
const loadingStatus = ref(false)

const visited = ref<Record<HistoryTab, boolean>>({ git: false, snapshots: false })
const controller = shallowRef<AbortController | null>(null)
/** Never-aborting fallback; panels only render while a session controller exists. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const fallback = new AbortController()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const gitStatus = computed<HistoryStatusAvailable | null>(() =>
  status.value?.available && status.value.mode === 'git' ? status.value : null,
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const snapshotsAvailable = computed(
  () => status.value?.available === true && status.value.mode !== 'off',
)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const emptyReason = computed(() => {
  const current = status.value
  if (!current) return null
  if (!current.available) return current.hint ?? current.reason
  if (current.mode === 'off') return 'Project history is disabled (MT_HISTORY=off).'
  return null
})

async function loadStatus(): Promise<void> {
  const ctrl = new AbortController()
  controller.value = ctrl
  loadingStatus.value = true
  statusError.value = null
  try {
    const result = await fetchHistoryStatus(ctrl.signal)
    status.value = result
    const git = result.available && result.mode === 'git'
    tab.value = git ? 'git' : 'snapshots'
    visited.value = { git, snapshots: !git }
  } catch (cause) {
    if (ctrl.signal.aborted) return
    statusError.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loadingStatus.value = false
  }
}

function toggle(): void {
  open.value = !open.value
  if (open.value) {
    if (!status.value && !loadingStatus.value) void loadStatus()
  } else {
    close()
  }
}

function close(): void {
  open.value = false
  controller.value?.abort()
  controller.value = null
  status.value = null
  statusError.value = null
  visited.value = { git: false, snapshots: false }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectTab(next: HistoryTab): void {
  tab.value = next
  visited.value = { ...visited.value, [next]: true }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) close()
}

let unsubscribe: (() => void) | null = null
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  unsubscribe = onHistoryDrawerToggle(toggle)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unsubscribe?.()
  controller.value?.abort()
})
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
      title="Project history (Alt+H)"
      data-tooltip="Project history (Alt+H)"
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
          v-if="statusError"
          data-testid="history-error"
          class="m-3 flex items-center justify-between gap-2 rounded border border-red-300 bg-red-50 px-2 py-1.5 text-[11px] text-red-700"
        >
          <span>{{ statusError }}</span>
          <button
            type="button"
            data-testid="history-retry"
            class="shrink-0 rounded border border-red-300 px-2 py-0.5 hover:bg-red-100"
            @click="loadStatus"
          >
            Retry
          </button>
        </div>

        <p v-else-if="loadingStatus || !status" class="px-3 py-3 text-[11px] text-gray-500">
          Loading history status...
        </p>

        <div
          v-else-if="emptyReason"
          data-testid="history-empty"
          class="m-3 rounded border border-dashed border-gray-300 bg-white px-3 py-3 text-xs text-gray-600"
        >
          {{ emptyReason }}
        </div>

        <template v-else>
          <div
            data-testid="history-tabs"
            role="tablist"
            aria-label="History source"
            class="flex shrink-0 items-center gap-1 border-b border-gray-200 px-3 py-1.5"
          >
            <button
              type="button"
              role="tab"
              id="history-tab-git"
              data-testid="history-tab-git"
              :aria-selected="tab === 'git'"
              aria-controls="history-panel-git"
              class="rounded px-2 py-1 text-[11px] font-medium transition-colors"
              :class="
                tab === 'git'
                  ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-300'
                  : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
              "
              @click="selectTab('git')"
            >
              Git
            </button>
            <button
              type="button"
              role="tab"
              id="history-tab-snapshots"
              data-testid="history-tab-snapshots"
              :aria-selected="tab === 'snapshots'"
              aria-controls="history-panel-snapshots"
              class="rounded px-2 py-1 text-[11px] font-medium transition-colors"
              :class="
                tab === 'snapshots'
                  ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-300'
                  : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
              "
              @click="selectTab('snapshots')"
            >
              Snapshots
            </button>
          </div>

          <div data-testid="history-panel" class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <div v-show="tab === 'git'" id="history-panel-git" role="tabpanel" aria-labelledby="history-tab-git">
              <HistoryGitPanel
                v-if="visited.git && gitStatus"
                :key="declared ?? ''"
                :status="gitStatus"
                :declared="declared ?? null"
                :active="tab === 'git'"
                :signal="controller?.signal ?? fallback.signal"
              />
              <p v-else-if="tab === 'git'" class="text-[11px] text-gray-500">
                Git history is not available for this project; the Snapshots tab has the fallback
                history.
              </p>
            </div>
            <div
              v-show="tab === 'snapshots'"
              id="history-panel-snapshots"
              role="tabpanel"
              aria-labelledby="history-tab-snapshots"
            >
              <HistorySnapshotsPanel
                v-if="visited.snapshots && snapshotsAvailable"
                :key="declared ?? ''"
                :declared="declared ?? null"
                :head="status?.available ? (status.head ?? '') : ''"
                :active="tab === 'snapshots'"
                :signal="controller?.signal ?? fallback.signal"
              />
              <p v-else-if="tab === 'snapshots'" class="text-[11px] text-gray-500">
                Snapshot history is not available for this project.
              </p>
            </div>
          </div>
        </template>
      </aside>
    </div>
  </div>
</template>
