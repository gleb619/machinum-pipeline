<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Lab stub (T412): the tool arena.
 *
 * The real screen runs one tool at a time with editable inputs, arguments and settings so a user
 * can compare outputs before wiring the tool into a pipeline. Until the runner exists (T415/T416)
 * this screen keeps the shell, the search vocabulary and the empty state in place.
 */
interface LabTool {
  name: string
  description: string
}

const TOOLS: readonly LabTool[] = [
  { name: 'word-counter', description: 'Counts words, characters and symbols in an item.' },
  { name: 'heuristic-summary', description: 'Extractive summary without a model call.' },
  { name: 'llm-summary', description: 'Model-backed summary driven by prompt settings.' },
  { name: 'chapter-split', description: 'Splits long text into chapter exchanges.' },
  { name: 'markdown-tool', description: 'Normalizes Markdown structure and spacing.' },
  { name: 'ru-grammar', description: 'Russian grammar and typo pass over a text item.' },
]

const query = ref('')

// biome-ignore lint/correctness/noUnusedVariables: used in template
const filteredTools = computed(() => {
  const needle = query.value.trim().toLowerCase()
  if (!needle) return TOOLS
  return TOOLS.filter(
    (tool) =>
      tool.name.toLowerCase().includes(needle) || tool.description.toLowerCase().includes(needle),
  )
})
</script>

<template>
  <section data-testid="lab-view" class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
    <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Lab</h3>
    <p class="mt-2 max-w-prose text-xs text-gray-700">
      Tool arena: run a single tool with different inputs, arguments and settings, then compare
      the results before wiring it into a pipeline.
    </p>

    <label class="mt-3 block">
      <span class="sr-only">Search tools</span>
      <input
        v-model="query"
        type="search"
        data-testid="lab-view-search"
        placeholder="Search tools…"
        aria-label="Search tools"
        class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
      />
    </label>

    <ul data-testid="lab-view-list" class="mt-2 space-y-1">
      <li
        v-for="tool in filteredTools"
        :key="tool.name"
        class="rounded-md border border-gray-300 bg-white px-2 py-1"
      >
        <code class="block truncate font-mono text-xs leading-tight text-gray-800">
          {{ tool.name }}
        </code>
        <span class="block truncate text-[11px] leading-tight text-gray-500">
          {{ tool.description }}
        </span>
      </li>
    </ul>

    <p
      v-if="filteredTools.length === 0"
      data-testid="lab-view-empty"
      class="mt-2 text-xs text-gray-500"
    >
      No matching tools.
    </p>

    <div
      data-testid="lab-view-card"
      class="mt-3 rounded-md border border-dashed border-gray-300 bg-gray-50 px-3 py-2"
    >
      <p class="text-xs text-gray-700">
        Experiment runner is not wired yet — there is nothing to execute here.
      </p>
      <p class="mt-1 text-[11px] text-gray-500">Tool runs land in T415/T416.</p>
    </div>
  </section>
</template>
