<script setup lang="ts">
import { ref } from 'vue'
import MarkdownDocument from './MarkdownDocument.vue'

interface ChapterPaneSide {
  path: string
  label: string
  text: string
}

defineProps<{ left: ChapterPaneSide; right: ChapterPaneSide }>()

const syncScroll = ref(true)
const leftPane = ref<HTMLElement | null>(null)
const rightPane = ref<HTMLElement | null>(null)

function syncFrom(source: 'left' | 'right'): void {
  if (!syncScroll.value) return
  const from = source === 'left' ? leftPane.value : rightPane.value
  const to = source === 'left' ? rightPane.value : leftPane.value
  if (!from || !to) return
  const fromRange = from.scrollHeight - from.clientHeight
  const toRange = to.scrollHeight - to.clientHeight
  if (fromRange <= 0 || toRange <= 0) return
  const ratio = Math.min(1, Math.max(0, from.scrollTop / fromRange))
  const target = ratio * toRange
  if (Math.abs(to.scrollTop - target) < 1) return
  to.scrollTop = target
}
</script>

<template>
  <div data-testid="file-view-compare-pane" class="flex h-full min-h-0 flex-col gap-2">
    <div class="flex shrink-0 items-center gap-2 text-[10px] text-gray-500">
      <button
        type="button"
        data-testid="file-view-sync-scroll"
        :aria-pressed="syncScroll"
        class="rounded border border-gray-300 bg-white px-2 py-0.5 text-gray-600 hover:bg-gray-100"
        @click="syncScroll = !syncScroll"
      >
        Sync scroll
      </button>
      <span>{{ syncScroll ? 'Scroll positions follow each other' : 'Independent scrolling' }}</span>
    </div>

    <div class="grid min-h-0 flex-1 grid-cols-1 grid-rows-2 gap-2 md:grid-cols-2 md:grid-rows-1">
      <section class="flex min-h-0 flex-col overflow-hidden rounded border border-gray-200">
        <header class="shrink-0 border-b border-gray-200 bg-gray-50 px-2 py-1">
          <span class="text-[10px] font-semibold uppercase tracking-wide text-gray-700">
            {{ left.label }}
          </span>
          <span class="ml-2 truncate font-mono text-[10px] text-gray-400">{{ left.path }}</span>
        </header>
        <div
          id="file-view-compare-left"
          ref="leftPane"
          data-testid="file-view-compare-left"
          class="min-h-0 flex-1 overflow-auto p-3"
          @scroll="syncFrom('left')"
        >
          <MarkdownDocument :text="left.text" />
        </div>
      </section>

      <section class="flex min-h-0 flex-col overflow-hidden rounded border border-gray-200">
        <header class="shrink-0 border-b border-gray-200 bg-gray-50 px-2 py-1">
          <span class="text-[10px] font-semibold uppercase tracking-wide text-gray-700">
            {{ right.label }}
          </span>
          <span class="ml-2 truncate font-mono text-[10px] text-gray-400">{{ right.path }}</span>
        </header>
        <div
          id="file-view-compare-right"
          ref="rightPane"
          data-testid="file-view-compare-right"
          class="min-h-0 flex-1 overflow-auto p-3"
          @scroll="syncFrom('right')"
        >
          <MarkdownDocument :text="right.text" />
        </div>
      </section>
    </div>
  </div>
</template>
