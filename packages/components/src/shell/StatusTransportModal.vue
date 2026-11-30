<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'
import { type InspectDocument, fetchInspect } from '../lib/chrome-api'
import { TEXT, clock, stateColor, stateLabel } from '../lib/contract'
import { useDrawerSize } from '../lib/drawer-size'
import { copyText } from '../lib/notifications'
import type { LiveState } from '../lib/transport/live'
import {
  type LiveRun,
  forceLiveTier,
  retryLiveTransport,
  subscribeLiveRuns,
} from '../lib/transport/live-runs'
import { shortRunId } from '../workspace/routes'
import { TIER_CLASS, TIER_GLYPH, TIER_HINT, TIER_LABEL } from './transport-status'
import type { StatusTransportModalHandle } from './types'

/**
 * Transport status modal (layout.md §10.7, T442; absorbs T402).
 *
 * Opened from the footer's `status-sse` segment through the exposed `open()` handle (T469): the
 * modal owns its visibility, so the page lock, the live subscription, the run fetch and the focus
 * move all happen once in `open()` and are released in `close()`. It teleports to `body` because
 * the footer is a `flex … overflow-hidden` row inside an `h-screen overflow-hidden` root: an
 * in-place panel would be clipped. Everything the ladder knows is here (tier and why, retries,
 * next upgrade attempt, cursor, last event) plus the active run's state, log tail and dead letters
 * (T402 content).
 *
 * The manual tier buttons are overrides, not switches: after a forced tier fails `failureThreshold`
 * times the ladder downgrades on its own again.
 */
const props = defineProps<{
  /** Live transport snapshot; the shell owns the subscription. */
  live: LiveState
  /** Active run tab's id (`statusRun`), when there is one. */
  runId?: string
  /** Run state from the tab list, shown before the inspect call resolves. */
  runState?: string
}>()

const emit = defineEmits<{
  close: []
}>()

const STATUS_TEXT = {
  title: 'Live transport',
  close: 'Close transport status',
  heading: 'Connection',
  runHeading: 'Active run',
  forceSse: 'Force sse',
  forcePoll: 'Force poll',
  retry: 'Retry now',
  copy: 'Copy',
  copied: 'Copied',
  noError: 'none',
  noEvents: 'no events yet',
  noUpgrade: 'not scheduled',
  noLog: 'No log lines.',
  noDeadLetters: 'No dead letters.',
  loadingRun: 'Loading run detail…',
  browserOnline: 'online',
  browserOffline: 'offline (browser says so)',
} as const

const panel = ref<HTMLElement | null>(null)
/** The modal owns its visibility; the footer only mirrors it for `aria-expanded`. */
const visible = ref(false)
/** Modal width modes (`sm`/`md`/`xl`), persisted per surface like every other drawer. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('status-transport')
const inspect = ref<InspectDocument | null>(null)
const inspectLoading = ref(false)
const inspectError = ref<string | null>(null)
const copiedError = ref(false)
const browserOnline = ref(typeof navigator === 'undefined' ? true : navigator.onLine)

let sequence = 0
let unwatchLive: (() => void) | undefined
let liveRev: string | null = null
let bodyLocked = false

const tier = computed(() => props.live.tier)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tierGlyph = computed(() => TIER_GLYPH[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tierLabel = computed(() => TIER_LABEL[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tierClass = computed(() => TIER_CLASS[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tierHint = computed(() => TIER_HINT[tier.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const lastEvent = computed(() =>
  props.live.lastEventAt === null
    ? STATUS_TEXT.noEvents
    : clock(new Date(props.live.lastEventAt).toISOString()),
)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nextUpgrade = computed(() =>
  props.live.nextUpgradeAt === null
    ? STATUS_TEXT.noUpgrade
    : clock(new Date(props.live.nextUpgradeAt).toISOString()),
)
/** Dead letters plus any failed checkpoint step: the run's own error list. */
const runErrors = computed<string[]>(() => {
  const doc = inspect.value
  if (!doc) return []
  const dead = doc.deadLetters.map(
    (entry) => `${entry.stepId} · ${entry.error.name}: ${entry.error.message}`,
  )
  const failed = collectFailedSteps(doc.checkpoint).map((step) => `${step} · failed`)
  return [...dead, ...failed]
})
const lastRunError = computed(() => runErrors.value[runErrors.value.length - 1] ?? '')

function collectFailedSteps(node: InspectDocument['checkpoint'], out: string[] = []): string[] {
  if (!node) return out
  if (node.state === 'failed') out.push(node.stepId)
  for (const child of node.children ?? []) collectFailedSteps(child, out)
  return out
}

function close(): void {
  if (!visible.value) return
  visible.value = false
  detachLive()
  sequence += 1
  inspect.value = null
  inspectError.value = null
  inspectLoading.value = false
  unlockPage()
  emit('close')
}

/** Show the modal: lock the page, follow the live feed, load the active run, take the focus. */
function open(): void {
  if (visible.value) return
  visible.value = true
  lockPage()
  attachLive()
  void loadInspect(props.runId)
  void nextTick(() => panel.value?.focus())
}

/**
 * Lock the scrolling element only when it actually scrolls.
 *
 * The shell root is `h-screen overflow-hidden`, so normally nothing behind the backdrop moves and
 * toggling `overflow` would only make the page jump by the scrollbar width. When a host does scroll,
 * the removed scrollbar is compensated with padding (scrollbar-gutter-safe).
 */
function lockPage(): void {
  if (bodyLocked) return
  const root = document.documentElement
  if (root.scrollHeight <= window.innerHeight) return
  const gutter = Math.max(0, window.innerWidth - root.clientWidth)
  root.style.overflow = 'hidden'
  if (gutter > 0) root.style.paddingRight = `${gutter}px`
  bodyLocked = true
}

function unlockPage(): void {
  if (!bodyLocked) return
  const root = document.documentElement
  root.style.overflow = ''
  root.style.paddingRight = ''
  bodyLocked = false
}

function focusables(): HTMLElement[] {
  const root = panel.value
  if (!root) return []
  const selector =
    'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  return Array.from(root.querySelectorAll<HTMLElement>(selector))
}

function onKeydown(event: KeyboardEvent): void {
  if (!visible.value) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    close()
    return
  }
  if (event.key !== 'Tab') return
  const items = focusables()
  if (items.length === 0) {
    event.preventDefault()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  const inside = active instanceof HTMLElement && panel.value?.contains(active) === true
  if (!inside) {
    event.preventDefault()
    ;(first ?? panel.value)?.focus()
    return
  }
  if (event.shiftKey && active === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first?.focus()
  }
}

function onNetworkChange(): void {
  browserOnline.value = navigator.onLine
}

/** Navigating changes the active run, so the modal closes instead of showing a stale one. */
function onHashChange(): void {
  if (visible.value) close()
}

async function loadInspect(runId: string | undefined): Promise<void> {
  const id = runId?.trim()
  const seq = ++sequence
  if (!id) {
    inspect.value = null
    inspectError.value = null
    inspectLoading.value = false
    return
  }
  inspectLoading.value = true
  inspectError.value = null
  try {
    const doc = await fetchInspect(id)
    if (seq !== sequence || !visible.value) return
    inspect.value = doc
  } catch (error) {
    if (seq !== sequence || !visible.value) return
    inspectError.value = error instanceof Error ? error.message : 'inspect failed'
  } finally {
    if (seq === sequence) inspectLoading.value = false
  }
}

function attachLive(): void {
  if (unwatchLive !== undefined) return
  liveRev = null
  unwatchLive = subscribeLiveRuns((runs: LiveRun[]) => {
    const id = props.runId?.trim()
    if (!visible.value || !id) return
    const entry = runs.find((run) => run.id === id)
    if (!entry || entry.rev === liveRev) return
    liveRev = entry.rev
    void loadInspect(id)
  })
}

function detachLive(): void {
  unwatchLive?.()
  unwatchLive = undefined
  liveRev = null
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onForce(next: 'sse' | 'poll'): void {
  forceLiveTier(next)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onRetry(): void {
  retryLiveTransport()
  void loadInspect(props.runId)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copyLastError(): Promise<void> {
  const text = props.live.lastError ?? lastRunError.value
  if (!text) return
  copiedError.value = await copyText(text)
  if (!copiedError.value) return
  setTimeout(() => {
    copiedError.value = false
  }, 1500)
}

defineExpose<StatusTransportModalHandle>({ open, close })

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('hashchange', onHashChange)
  window.addEventListener('online', onNetworkChange)
  window.addEventListener('offline', onNetworkChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('hashchange', onHashChange)
  window.removeEventListener('online', onNetworkChange)
  window.removeEventListener('offline', onNetworkChange)
  detachLive()
  sequence += 1
  unlockPage()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center"
      data-testid="status-sse-modal-root"
    >
      <div
        data-testid="status-sse-modal-backdrop"
        class="absolute inset-0 bg-gray-900/40"
        aria-hidden="true"
        @click="close"
      />

      <section
        ref="panel"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="status-sse-modal-title"
        data-testid="status-sse-modal"
        class="relative z-10 flex max-h-[min(24rem,80vh)] flex-col overflow-hidden rounded-lg border border-gray-300 bg-white text-[11px] text-gray-700 shadow-2xl outline-none"
        :class="widthClass"
      >
        <header
          class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-3"
        >
          <h2
            id="status-sse-modal-title"
            class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-900"
          >
            <span :class="tierClass" aria-hidden="true">{{ tierGlyph }}</span>
            {{ STATUS_TEXT.title }}
          </h2>
          <div class="flex shrink-0 items-center gap-1">
            <DrawerSizeToggle :size="size" @update:size="setSize" />
            <button
              type="button"
              data-testid="status-sse-modal-close"
              class="flex h-6 w-6 items-center justify-center rounded text-gray-500 hover:bg-gray-100 hover:text-gray-900"
              :aria-label="STATUS_TEXT.close"
              :title="`${STATUS_TEXT.close} (Esc)`"
              @click="close"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
        </header>

        <div class="min-h-0 flex-1 overflow-auto overscroll-contain px-3 py-2">
          <section data-testid="status-sse-modal-transport">
            <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
              {{ STATUS_TEXT.heading }}
            </h3>
            <p data-testid="status-sse-modal-tier" class="mt-1 flex items-center gap-1.5">
              <span :class="tierClass" aria-hidden="true">{{ tierGlyph }}</span>
              <span class="font-mono font-medium">{{ tierLabel }}</span>
              <span class="text-gray-500">{{ tierHint }}</span>
            </p>

            <dl class="mt-1 grid grid-cols-[92px_1fr] gap-x-2 gap-y-0.5">
              <dt class="text-gray-500">last event</dt>
              <dd data-testid="status-sse-modal-last-event" class="font-mono">{{ lastEvent }}</dd>
              <dt class="text-gray-500">cursor</dt>
              <dd data-testid="status-sse-modal-cursor" class="font-mono tabular-nums">
                {{ live.since }}
              </dd>
              <dt class="text-gray-500">retries</dt>
              <dd data-testid="status-sse-modal-retries" class="font-mono tabular-nums">
                {{ live.failures }}
              </dd>
              <dt class="text-gray-500">last error</dt>
              <dd data-testid="status-sse-modal-error" class="flex min-w-0 items-baseline gap-1">
                <span class="min-w-0 break-words font-mono text-red-600">
                  {{ live.lastError ?? STATUS_TEXT.noError }}
                </span>
                <button
                  v-if="live.lastError || lastRunError"
                  type="button"
                  data-testid="status-sse-modal-copy-error"
                  class="shrink-0 underline hover:opacity-80"
                  @click="copyLastError"
                >
                  {{ copiedError ? STATUS_TEXT.copied : STATUS_TEXT.copy }}
                </button>
              </dd>
              <dt class="text-gray-500">next upgrade</dt>
              <dd data-testid="status-sse-modal-upgrade" class="font-mono">{{ nextUpgrade }}</dd>
              <dt class="text-gray-500">browser</dt>
              <dd data-testid="status-sse-modal-online" class="font-mono">
                {{ browserOnline ? STATUS_TEXT.browserOnline : STATUS_TEXT.browserOffline }}
              </dd>
            </dl>

            <div class="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="status-sse-modal-force-sse"
                class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-100 disabled:opacity-40"
                :disabled="tier === 'sse'"
                @click="onForce('sse')"
              >
                {{ STATUS_TEXT.forceSse }}
              </button>
              <button
                type="button"
                data-testid="status-sse-modal-force-poll"
                class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-100 disabled:opacity-40"
                :disabled="tier === 'poll'"
                @click="onForce('poll')"
              >
                {{ STATUS_TEXT.forcePoll }}
              </button>
              <button
                type="button"
                data-testid="status-sse-modal-retry"
                class="rounded border border-gray-300 px-2 py-0.5 hover:bg-gray-100"
                @click="onRetry"
              >
                {{ STATUS_TEXT.retry }}
              </button>
            </div>
          </section>

          <section class="mt-3 border-t border-gray-200 pt-2" data-testid="status-sse-modal-run">
            <h3 class="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
              {{ STATUS_TEXT.runHeading }}
            </h3>

            <p v-if="!runId" data-testid="status-sse-modal-run-empty" class="mt-1 text-gray-500">
              {{ TEXT.noRunSelected }}
            </p>

            <template v-else>
              <dl class="mt-1 grid grid-cols-[92px_1fr] gap-x-2 gap-y-0.5">
                <dt class="text-gray-500">run</dt>
                <dd data-testid="status-sse-modal-run-id" class="truncate font-mono">
                  {{ shortRunId(runId) }}
                </dd>
                <dt class="text-gray-500">state</dt>
                <dd
                  data-testid="status-sse-modal-run-state"
                  class="font-medium uppercase"
                  :class="stateColor(inspect?.state ?? runState ?? '')"
                >
                  {{ stateLabel(inspect?.state ?? runState ?? 'unknown') }}
                </dd>
                <dt class="text-gray-500">pipeline</dt>
                <dd data-testid="status-sse-modal-run-pipeline" class="truncate font-mono">
                  {{ inspect?.pipelineName ?? inspect?.pipelineId ?? '—' }}
                </dd>
                <dt class="text-gray-500">updated</dt>
                <dd data-testid="status-sse-modal-run-updated" class="font-mono">
                  {{ inspect ? clock(inspect.updatedAt) : '—' }}
                </dd>
              </dl>

              <p
                v-if="inspectLoading && !inspect"
                data-testid="status-sse-modal-run-loading"
                class="mt-2 text-gray-500"
              >
                {{ STATUS_TEXT.loadingRun }}
              </p>
              <div
                v-else-if="inspectError"
                data-testid="status-sse-modal-run-error"
                class="mt-2 rounded border border-red-300 bg-red-50 px-2 py-1 text-red-600"
              >
                <span class="block break-words">{{ inspectError }}</span>
                <button
                  type="button"
                  data-testid="status-sse-modal-run-error-retry"
                  class="mt-1 underline hover:opacity-80"
                  @click="loadInspect(runId)"
                >
                  Retry
                </button>
              </div>

              <h4 class="mt-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                Errors
              </h4>
              <ul v-if="runErrors.length > 0" data-testid="status-sse-modal-dead-letters">
                <li
                  v-for="line in runErrors"
                  :key="line"
                  class="break-words font-mono text-red-600"
                >
                  {{ line }}
                </li>
              </ul>
              <p v-else data-testid="status-sse-modal-dead-letters-empty" class="text-gray-500">
                {{ STATUS_TEXT.noDeadLetters }}
              </p>

              <h4 class="mt-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
                Log tail
              </h4>
              <pre
                v-if="inspect && inspect.logTail.length > 0"
                data-testid="status-sse-modal-log"
                class="max-h-32 overflow-auto overscroll-contain rounded bg-gray-50 p-1.5 font-mono text-[10px] leading-snug whitespace-pre-wrap break-words"
                >{{ inspect.logTail.join('\n') }}</pre
              >
              <p v-else data-testid="status-sse-modal-log-empty" class="text-gray-500">
                {{ STATUS_TEXT.noLog }}
              </p>
            </template>
          </section>
        </div>
      </section>
    </div>
  </Teleport>
</template>
