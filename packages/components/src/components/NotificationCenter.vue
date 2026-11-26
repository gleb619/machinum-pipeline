<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  type NotificationEntry,
  copyText,
  severityDotClass,
  useNotifications,
} from '../lib/notifications'

const notifications = useNotifications()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const unread = computed(() => notifications.unreadCount)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggle(): void {
  open.value = !open.value
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function select(entry: NotificationEntry): void {
  notifications.markRead(entry.id)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function markAllRead(): void {
  notifications.markAllRead()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clear(): void {
  notifications.clear()
}

/** `message` carries the error detail; the title alone is rarely enough to paste into a ticket. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
async function copy(entry: NotificationEntry): Promise<void> {
  await copyText(entry.message ? `${entry.title}\n${entry.message}` : entry.title)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function onDocumentPointerDown(event: Event): void {
  if (!open.value) return
  const host = root.value
  if (host && event.target instanceof Node && host.contains(event.target)) return
  open.value = false
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) open.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeydown)
})
</script>

<template>
  <div ref="root" class="relative">
    <button
      type="button"
      data-testid="notifications-button"
      aria-haspopup="menu"
      :aria-expanded="open"
      aria-label="Notifications"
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
        <path d="M4 6.5a4 4 0 0 1 8 0v2.2l1.2 1.8H2.8L4 8.7Z" />
        <path d="M6.5 12.5a1.5 1.5 0 0 0 3 0" />
      </svg>
      <span
        v-if="unread > 0"
        data-testid="notifications-badge"
        class="absolute -right-1 -top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold leading-4 text-white"
      >
        {{ unread > 99 ? '99+' : unread }}
      </span>
    </button>

    <div
      v-if="open"
      data-testid="notifications-menu"
      role="menu"
      aria-label="Notifications"
      class="absolute right-0 top-full z-50 mt-1 w-80 max-h-80 overflow-y-auto rounded-md border border-gray-300 bg-white py-1 shadow-md"
    >
      <p
        v-if="notifications.notifications.length === 0"
        data-testid="notifications-empty"
        class="px-3 py-4 text-center text-xs text-gray-500"
      >
        No notifications
      </p>

      <div
        v-for="entry in notifications.notifications"
        :key="entry.id"
        role="menuitem"
        tabindex="0"
        :data-testid="`notification-item-${entry.id}`"
        :data-severity="entry.severity"
        class="flex w-full cursor-pointer items-start gap-2 px-3 py-2 text-left hover:bg-gray-50"
        :class="entry.read ? 'opacity-60' : ''"
        @click="select(entry)"
        @keydown.enter="select(entry)"
      >
        <span
          aria-hidden="true"
          class="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
          :class="severityDotClass(entry.severity)"
        />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-xs font-medium text-gray-800">{{ entry.title }}</span>
          <span
            v-if="entry.message"
            data-testid="notification-message"
            class="mt-0.5 line-clamp-2 break-words text-[10px] text-gray-600"
            >{{ entry.message }}</span
          >
          <span
            v-if="entry.source"
            class="mt-0.5 block truncate font-mono text-[10px] text-gray-500"
          >
            {{ entry.source }}
          </span>
        </span>
        <time
          class="shrink-0 font-mono text-[10px] text-gray-400"
          :datetime="new Date(entry.at).toISOString()"
        >
          {{ formatTime(entry.at) }}
        </time>
        <button
          type="button"
          :data-testid="`notification-copy-${entry.id}`"
          aria-label="Copy notification"
          title="Copy notification"
          class="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          @click.stop="copy(entry)"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-3.5 w-3.5"
          >
            <rect x="5.5" y="5.5" width="7.5" height="8.5" rx="1.2" />
            <path d="M3 10.5V3.2A1.2 1.2 0 0 1 4.2 2h6.3" />
          </svg>
        </button>
      </div>

      <div class="mt-1 flex items-center justify-between border-t border-gray-200 px-2 pt-1">
        <button
          type="button"
          data-testid="notifications-mark-all"
          class="rounded px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          @click="markAllRead"
        >
          Mark all read
        </button>
        <button
          type="button"
          data-testid="notifications-clear"
          class="rounded px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100"
          @click="clear"
        >
          Clear
        </button>
      </div>
    </div>
  </div>
</template>
