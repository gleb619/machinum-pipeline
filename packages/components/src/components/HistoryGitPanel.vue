<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  type HistoryCommit,
  type HistoryDiffAvailable,
  type HistoryStatusAvailable,
  fetchHistoryCommits,
  fetchHistoryDiff,
} from '../lib/history-api'
import { isEditableTarget } from '../shell/keymap'
import DiffView from './DiffView.vue'

/**
 * Git tab of the history drawer (T455): branch/status header, commit list for the active
 * declared path (whole project when none), and the per-commit diff for that file.
 */

const props = defineProps<{
  status: HistoryStatusAvailable
  declared: string | null
  active: boolean
  signal: AbortSignal
}>()

const commits = ref<HistoryCommit[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const unborn = ref(false)
const selected = ref<string | null>(null)
const diff = ref<HistoryDiffAvailable | null>(null)
const diffLoading = ref(false)
const diffError = ref<string | null>(null)
const againstWorktree = ref(false)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const branchLabel = computed(() => {
  if (props.status.branch) return props.status.branch
  return props.status.detached
    ? `detached at ${props.status.head?.slice(0, 7) ?? '?'}`
    : 'no branch'
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const aheadBehind = computed(() => {
  const parts: string[] = []
  if (props.status.ahead) parts.push(`↑${props.status.ahead}`)
  if (props.status.behind) parts.push(`↓${props.status.behind}`)
  return parts.join(' ')
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const dirty = computed(() => {
  const d = props.status.dirty
  return d.staged + d.modified + d.untracked + d.conflicted > 0 ? d : null
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const canCompareWorktree = computed(
  () => props.status.dirty.modified > 0 || props.status.dirty.staged > 0,
)

function failure(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isAbort(cause: unknown): boolean {
  return props.signal.aborted || (cause instanceof DOMException && cause.name === 'AbortError')
}

async function loadCommits(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const result = await fetchHistoryCommits({ declared: props.declared }, props.signal)
    if (!result.available) {
      error.value = result.hint ?? result.reason
      commits.value = []
      return
    }
    commits.value = result.commits
    unborn.value = result.unborn
  } catch (cause) {
    if (isAbort(cause)) return
    error.value = failure(cause)
  } finally {
    loading.value = false
  }
}

async function loadDiff(): Promise<void> {
  const sha = selected.value
  if (!sha) return
  diffLoading.value = true
  diffError.value = null
  diff.value = null
  try {
    const query = againstWorktree.value
      ? { declared: props.declared, from: sha, to: 'worktree' }
      : { declared: props.declared, to: sha }
    const result = await fetchHistoryDiff(query, props.signal)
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

function selectCommit(sha: string): void {
  if (selected.value === sha) return
  selected.value = sha
  void loadDiff()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function retryDiff(): void {
  void loadDiff()
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.active || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
  if (isEditableTarget(event.target)) return
  const list = commits.value
  if (list.length === 0) return
  event.preventDefault()
  const index = list.findIndex((commit) => commit.sha === selected.value)
  const next = event.key === 'ArrowDown' ? index + 1 : index - 1
  const commit = list[Math.min(Math.max(next, 0), list.length - 1)]
  if (commit) selectCommit(commit.sha)
}

// The drawer remounts this panel (`:key`) when the declared path changes, so no prop watch.
// biome-ignore lint/correctness/noUnusedVariables: used in template
function onWorktreeToggle(): void {
  void loadDiff()
}

onMounted(() => {
  void loadCommits()
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div>
    <div data-testid="history-git-status" class="mb-2 rounded border border-gray-200 bg-white px-2 py-1.5">
      <p class="flex flex-wrap items-center gap-x-2 text-[11px] text-gray-700">
        <span class="font-mono font-semibold">{{ branchLabel }}</span>
        <span v-if="aheadBehind" class="text-gray-500">{{ aheadBehind }}</span>
        <span
          v-if="dirty"
          data-testid="history-dirty"
          class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700"
          >dirty</span
        >
      </p>
      <p v-if="dirty" class="mt-0.5 text-[10px] text-gray-500">
        {{ dirty.staged }} staged · {{ dirty.modified }} modified · {{ dirty.untracked }} untracked ·
        {{ dirty.conflicted }} conflicted
      </p>
      <details v-if="status.branches.length > 0" data-testid="history-branches" class="mt-1">
        <summary class="cursor-pointer text-[10px] text-gray-500">
          Branches ({{ status.branches.length }})
        </summary>
        <ul class="mt-0.5 space-y-0.5">
          <li
            v-for="branch in status.branches"
            :key="branch.name"
            class="flex items-center gap-1 font-mono text-[10px] text-gray-600"
          >
            <span v-if="branch.current" aria-hidden="true">●</span>
            <span :class="branch.current ? 'font-semibold text-gray-900' : ''">{{ branch.name }}</span>
            <span class="text-gray-400">{{ branch.sha.slice(0, 7) }}</span>
          </li>
        </ul>
      </details>
    </div>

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
        @click="loadCommits"
      >
        Retry
      </button>
    </div>

    <p v-else-if="loading" class="py-2 text-[11px] text-gray-500">Loading commits...</p>
    <p v-else-if="unborn || commits.length === 0" data-testid="history-no-commits" class="py-2 text-[11px] text-gray-500">
      No commits yet.
    </p>

    <ul v-else data-testid="history-commits" class="mb-2 divide-y divide-gray-100 rounded border border-gray-200 bg-white">
      <li v-for="commit in commits" :key="commit.sha">
        <button
          type="button"
          :data-testid="`history-commit-${commit.sha}`"
          class="block w-full px-2 py-1.5 text-left hover:bg-gray-50"
          :class="selected === commit.sha ? 'bg-blue-50 ring-1 ring-inset ring-blue-200' : ''"
          @click="selectCommit(commit.sha)"
        >
          <span class="block truncate text-[11px] font-medium text-gray-800">{{ commit.subject }}</span>
          <span class="block text-[10px] text-gray-500">
            <span class="font-mono">{{ commit.shortSha }}</span> · {{ commit.author }} ·
            {{ commit.date.slice(0, 10) }}
          </span>
        </button>
      </li>
    </ul>

    <label
      v-if="canCompareWorktree && selected"
      class="mb-2 flex items-center gap-1.5 text-[11px] text-gray-600"
    >
      <input
        v-model="againstWorktree"
        type="checkbox"
        data-testid="history-vs-worktree"
        @change="onWorktreeToggle"
      />
      Compare against the current (unsaved-in-git) file
    </label>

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
        @click="retryDiff"
      >
        Retry
      </button>
    </div>
    <p v-else-if="diffLoading" class="py-2 text-[11px] text-gray-500">Loading diff...</p>
    <template v-else-if="diff">
      <div data-testid="history-diff">
        <p v-if="diff.binary" class="py-2 text-[11px] text-gray-500">
          Binary file &mdash; diff not shown.
        </p>
        <p v-else-if="diff.empty" data-testid="history-diff-empty" class="py-2 text-[11px] text-gray-500">
          This commit does not touch this file.
        </p>
        <DiffView
          v-else
          :hunks="diff.hunks"
          :stats="diff.stats"
          :truncated="diff.truncated"
          :too-large="diff.tooLarge"
        />
      </div>
    </template>
  </div>
</template>
