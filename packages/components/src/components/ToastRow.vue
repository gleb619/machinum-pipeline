<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { type NotificationSeverity, copyText } from '../lib/notifications'

/**
 * One transient shell message. Severity drives colour: the prop wins, otherwise the message text
 * is sniffed (legacy call sites), defaulting to a success-green row.
 */
const props = withDefaults(
  defineProps<{ message: string | null; severity?: NotificationSeverity; ttlMs?: number }>(),
  { severity: undefined, ttlMs: 6000 },
)
const emit = defineEmits<{ dismiss: [] }>()

const SEVERITY_CLASSES: Readonly<Record<NotificationSeverity, string>> = {
  success: 'border-green-300 bg-green-50 text-green-700',
  info: 'border-blue-300 bg-blue-50 text-blue-700',
  warning: 'border-amber-300 bg-amber-50 text-amber-700',
  error: 'border-red-300 bg-red-50 text-red-700',
}

const severity = computed<NotificationSeverity>(() => {
  if (props.severity) return props.severity
  return /error|fail|invalid/i.test(props.message ?? '') ? 'error' : 'success'
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const severityClasses = computed(() => SEVERITY_CLASSES[severity.value])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const role = computed(() =>
  severity.value === 'error' || severity.value === 'warning' ? 'alert' : 'status',
)

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(): Promise<void> {
  if (!props.message) return
  const ok = await copyText(props.message)
  if (!ok) return
  copied.value = true
  if (copiedTimer !== null) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copiedTimer = null
    copied.value = false
  }, 1200)
}

let timer: ReturnType<typeof setTimeout> | null = null
let deadline = 0
const remainingMs = ref(0)

function clearTimer(): void {
  if (timer === null) return
  clearTimeout(timer)
  timer = null
}

function arm(ms: number): void {
  clearTimer()
  if (ms <= 0) return
  remainingMs.value = ms
  deadline = Date.now() + ms
  timer = setTimeout(() => {
    timer = null
    emit('dismiss')
  }, ms)
}

/** Reset the countdown whenever a new message (or TTL) arrives. */
function restart(): void {
  clearTimer()
  if (!props.message || props.ttlMs <= 0) return
  arm(props.ttlMs)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function pause(): void {
  if (timer === null) return
  clearTimer()
  remainingMs.value = Math.max(0, deadline - Date.now())
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function resume(): void {
  if (props.message === null || props.ttlMs <= 0) return
  if (remainingMs.value > 0) arm(remainingMs.value)
}

onMounted(restart)
watch(() => [props.message, props.ttlMs], restart)
onBeforeUnmount(() => {
  clearTimer()
  if (copiedTimer !== null) clearTimeout(copiedTimer)
})
</script>

<template>
  <div
    v-if="message"
    data-testid="toast"
    :data-severity="severity"
    :role="role"
    class="mb-6 flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
    :class="severityClasses"
    @mouseenter="pause"
    @mouseleave="resume"
  >
    <span data-testid="toast-message" class="min-w-0 flex-1 break-words">{{ message }}</span>
    <div class="flex shrink-0 items-center gap-1">
      <button
        type="button"
        data-testid="toast-copy"
        aria-label="Copy message"
        class="rounded px-1.5 py-0.5 font-mono text-[11px] leading-none opacity-60 hover:opacity-100"
        @click="copy"
      >
        {{ copied ? 'Copied' : 'Copy' }}
      </button>
      <button
        type="button"
        data-testid="toast-dismiss"
        aria-label="Dismiss message"
        class="px-1 font-mono text-lg leading-none text-current opacity-60 hover:opacity-100"
        @click="emit('dismiss')"
      >
        &times;
      </button>
    </div>
  </div>
</template>
