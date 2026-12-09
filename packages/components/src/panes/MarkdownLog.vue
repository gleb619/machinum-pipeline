<script setup lang="ts">
import { computed } from 'vue'
import MarkdownBlocks from './MarkdownBlocks.vue'
import { parseMarkdown } from './markdown-blocks'

/**
 * Tiny dependency-free Markdown renderer for run reports and read-only documents.
 *
 * Supports `#`–`###` headings, paragraphs, unordered lists, fenced code, GFM pipe tables,
 * blockquotes, thematic rules, `**bold**`, inline code and `[label](target)` links. Only
 * `http:`, `https:`, `#` and relative hrefs render as anchors. Every value goes through Vue
 * interpolation, so HTML in the source is escaped; the component never uses `v-html`.
 */
const props = defineProps<{ markdown: string }>()

const blocks = computed(() => parseMarkdown(props.markdown))
</script>

<template>
  <div data-testid="markdown-log" class="text-xs leading-relaxed text-gray-800">
    <MarkdownBlocks :blocks="blocks" />
  </div>
</template>
