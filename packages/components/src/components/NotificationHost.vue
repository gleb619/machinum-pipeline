<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import {
  type NotificationEntry,
  type NotificationSeverity,
  autoDismissDelay,
  severityClass,
  severityDotClass,
  useNotifications,
} from '../lib/notifications'

const notifications = useNotifications()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
function roleFor(severity: NotificationSeverity): 'status' | 'alert' {
  return severity === 'warning' || severity === 'error' ? 'alert' : 'status'
}

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer === undefined) return
  clearTimeout(timer)
  timers.delete(id)
}

function schedule(entry: NotificationEntry): void {
  if (timers.has(entry.id)) return
  const delay = autoDismissDelay(entry)
  if (delay === null) return

  const remaining = Math.max(0, entry.at + delay - Date.now())
  timers.set(
    entry.id,
    setTimeout(() => {
      timers.delete(entry.id)
      notifications.dismiss(entry.id)
    }, remaining),
  )
}

function syncTimers(entries: readonly NotificationEntry[]): void {
  const live = new Set(entries.map((entry) => entry.id))
  for (const id of timers.keys()) {
    if (!live.has(id)) clearTimer(id)
  }
  for (const entry of entries) schedule(entry)
}

watch(() => notifications.notifications.slice(), syncTimers, { immediate: true })

// biome-ignore lint/correctness/noUnusedVariables: used in template
function runAction(entry: NotificationEntry): void {
  if (!entry.action) return
  try {
    entry.action.run()
  } finally {
    notifications.dismiss(entry.id)
  }
}

onBeforeUnmount(() => {
  for (const id of timers.keys()) clearTimer(id)
})
</script>

<template>
  <aside
    data-testid="notifications-host"
    aria-label="Notifications"
    class="pointer-events-none fixed bottom-8 right-3 z-50 flex w-80 flex-col gap-2"
  >
    <div
      v-for="entry in notifications.notifications"
      :key="entry.id"
      :data-testid="`notification-${entry.id}`"
      :data-severity="entry.severity"
      :data-variant="entry.action ? 'snackbar' : 'toast'"
      :role="roleFor(entry.severity)"
      class="pointer-events-auto rounded-md border border-l-4 px-3 py-2 shadow-md"
      :class="severityClass(entry.severity)"
    >
      <div class="flex items-start gap-2">
        <span
          aria-hidden="true"
          class="mt-1 h-2 w-2 shrink-0 rounded-full"
          :class="severityDotClass(entry.severity)"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-semibold">{{ entry.title }}</p>
          <p v-if="entry.message" class="mt-0.5 whitespace-pre-wrap text-[11px]">
            {{ entry.message }}
          </p>
          <p v-if="entry.source" class="mt-0.5 truncate font-mono text-[10px] opacity-70">
            {{ entry.source }}
          </p>
          <div v-if="entry.action" class="mt-2 flex items-center gap-2">
            <button
              type="button"
              :data-testid="`notification-action-${entry.id}`"
              class="rounded border border-current px-2 py-0.5 text-[11px] font-medium hover:bg-white/60"
              @click="runAction(entry)"
            >
              {{ entry.action.label }}
            </button>
            <button
              type="button"
              :data-testid="`notification-dismiss-${entry.id}`"
              class="ml-auto px-1 font-mono text-base leading-none opacity-60 hover:opacity-100"
              aria-label="Dismiss notification"
              @click="notifications.dismiss(entry.id)"
            >
              &times;
            </button>
          </div>
        </div>
        <button
          v-if="!entry.action"
          type="button"
          :data-testid="`notification-dismiss-${entry.id}`"
          class="ml-1 px-1 font-mono text-base leading-none opacity-60 hover:opacity-100"
          aria-label="Dismiss notification"
          @click="notifications.dismiss(entry.id)"
        >
          &times;
        </button>
      </div>
    </div>
  </aside>
</template>
