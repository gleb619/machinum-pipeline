<script setup lang="ts">
import { computed } from 'vue'
import { splitFrontmatter } from '../lib/file-view'
import MarkdownLog from '../panes/MarkdownLog.vue'

const props = defineProps<{ text: string }>()

const document = computed(() => splitFrontmatter(props.text))
</script>

<template>
  <div data-testid="markdown-document" class="text-xs leading-relaxed text-gray-800">
    <details
      v-if="document.header !== null"
      data-testid="file-yaml-header"
      open
      class="mb-3 rounded border border-amber-200 bg-amber-50"
    >
      <summary
        class="cursor-pointer px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-800"
      >
        YAML header
      </summary>
      <pre
        data-testid="file-yaml-header-text"
        class="overflow-auto border-t border-amber-200 p-2 font-mono text-[10px] leading-relaxed text-amber-900"
      >{{ document.header }}</pre>
    </details>
    <MarkdownLog :markdown="document.body" />
  </div>
</template>
