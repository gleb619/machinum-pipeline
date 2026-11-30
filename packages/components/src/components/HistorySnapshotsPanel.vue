<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  type SnapshotDiffAvailable,
  type SnapshotEvent,
  fetchSnapshotDiff,
  fetchSnapshots,
  restoreSnapshot,
} from '../lib/history-api'
import { useNotifications } from '../lib/notifications'
import { isEditableTarget } from '../shell/keymap'
import DiffView from './DiffView.vue'

/**
 * Snapshots tab of the history drawer (T455): content-addressed write events for the active
 * declared path (T454), the diff against the previous event, and restore.
 */

const props = defineProps<{
  declared: string | null
  /** Live head sent as `expectedHead` on restore ('' when the project has no git head). */
  head: string
  active: boolean
  signal: AbortSignal
}>()

const notifications = useNotifications()

const events = ref<SnapshotEvent[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const selected = ref<string | null>(null)
const diff = ref<SnapshotDiffAvailable | null>(null)
const diffLoading = ref(false)
const diffError = ref<string | null>(null)

function failure(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isAbort(cause: unknown): boolean {
  return props.signal.aborted || (cause instanceof DOMException && cause.name === 'AbortError')
}

async function loadEvents(): Promise<void> {
  const declared = props.declared
  if (!declared) return
  loading.value = true
  error.value = null
  try {
    const result = await fetchSnapshots({ declared }, props.signal)
    if (!result.available) {
      error.value = result.hint ?? result.reason
      events.value = []
      return
    }
    events.value = result.events
  } catch (cause) {
    if (isAbort(cause)) return
    error.value = failure(cause)
  } finally {
    loading.value = false
  }
}

async function loadDiff(): Promise<void> {
  const declared = props.declared
  const id = selected.value
  if (!declared || !id) return
  diffLoading.value = true
  diffError.value = null
  diff.value = null
  try {
    const result = await fetchSnapshotDiff({ declared, id, against: 'prev' }, props.signal)
    if (!result.available) {
      diffError.value = result.hint ?? result.reason
      return
    }
    diff.value = result
  } catch (cause) {
    if (isAbort(cause)) return
    diffError.value = failure(cause)
  } finally {
    diffLoading.value = false
  }
}

function selectEvent(id: string): void {
  if (selected.value === id) return
  selected.value = id
  void loadDiff()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function restore(event: SnapshotEvent): Promise<void> {
  if (!window.confirm(`Restore ${event.path} from snapshot ${event.id}?`)) return
  try {
    const result = await restoreSnapshot({
      id: event.id,
      path: event.path,
      expectedHead: props.head,
    })
    if (!result.ok) {
      error.value = result.error
      return
    }
    notifications.push({
      severity: 'success',
      title: `Restored ${result.path}`,
      message: `New snapshot ${result.id}`,
      source: 'history',
    })
    await loadEvents()
  } catch (cause) {
    if (isAbort(cause)) return
    error.value = failure(cause)
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.active || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
  if (isEditableTarget(event.target)) return
  const list = events.value
  if (list.length === 0) return
  event.preventDefault()
  const index = list.findIndex((entry) => entry.id === selected.value)
  const next = event.key === 'ArrowDown' ? index + 1 : index - 1
  const entry = list[Math.min(Math.max(next, 0), list.length - 1)]
  if (entry) selectEvent(entry.id)
}

// The drawer remounts this panel (`:key`) when the declared path changes, so no prop watch.
onMounted(() => {
  void loadEvents()
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div>
    <p v-if="!declared" data-testid="history-snapshots-no-file" class="py-2 text-[11px] text-gray-500">
      Open a pipeline tab to see the snapshots of its file.
    </p>

    <template v-else>
      <div
        v-if="error"
        data-testid="history-error"
        class="mb-2 flex items-center justify-between gap-2 rounded border border-red-300 bg-red-50 px-2 py-1.5 text-[11px] text-red-700"
      >
        <span>{{ error }}</span>
        <button
          type="button"
          data-testid="history-retry"
          class="shrink-0 rounded border border-red-300 px-2 py-0.5 hover:bg-red-100"
          @click="loadEvents"
        >
          Retry
        </button>
      </div>

      <p v-else-if="loading" class="py-2 text-[11px] text-gray-500">Loading snapshots...</p>
      <p v-else-if="events.length === 0" data-testid="history-snapshots-empty" class="py-2 text-[11px] text-gray-500">
        No snapshots yet. Snapshots capture writes made through mt on this machine; edits from an
        external editor are not recorded.
      </p>

      <ul
        v-else
        data-testid="history-snapshots"
        class="mb-2 divide-y divide-gray-100 rounded border border-gray-200 bg-white"
      >
        <li v-for="event in events" :key="event.id" class="flex items-stretch">
          <button
            type="button"
            :data-testid="`history-snapshot-${event.id}`"
            class="min-w-0 flex-1 px-2 py-1.5 text-left hover:bg-gray-50"
            :class="selected === event.id ? 'bg-blue-50 ring-1 ring-inset ring-blue-200' : ''"
            @click="selectEvent(event.id)"
          >
            <span class="block truncate text-[11px] font-medium text-gray-800">
              {{ event.ts.slice(0, 19).replace('T', ' ') }} · {{ event.source }}
            </span>
            <span class="block text-[10px] text-gray-500">
              <span class="font-mono">{{ event.id.slice(0, 12) }}</span> · {{ event.bytes }} B<template v-if="event.deleted">
                · deleted</template
              >
            </span>
          </button>
          <button
            type="button"
            :data-testid="`history-restore-${event.id}`"
            class="shrink-0 border-l border-gray-100 px-2 text-[10px] text-gray-500 hover:bg-gray-50 hover:text-gray-800"
            @click="restore(event)"
          >
            Restore
          </button>
        </li>
      </ul>

      <div
        v-if="diffError"
        data-testid="history-error"
        class="flex items-center justify-between gap-2 rounded border border-red-300 bg-red-50 px-2 py-1.5 text-[11px] text-red-700"
      >
        <span>{{ diffError }}</span>
        <button
          type="button"
          data-testid="history-retry"
          class="shrink-0 rounded border border-red-300 px-2 py-0.5 hover:bg-red-100"
          @click="loadDiff"
        >
          Retry
        </button>
      </div>
      <p v-else-if="diffLoading" class="py-2 text-[11px] text-gray-500">Loading diff...</p>
      <div v-else-if="diff" data-testid="history-diff">
        <p v-if="diff.hunks.length === 0" class="py-2 text-[11px] text-gray-500">
          No changes against the previous snapshot.
        </p>
        <DiffView v-else :hunks="diff.hunks" :stats="diff.stats" :truncated="diff.truncated" />
      </div>
    </template>
  </div>
</template>
