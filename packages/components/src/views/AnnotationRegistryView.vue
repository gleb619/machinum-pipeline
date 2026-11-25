<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Annotation registry stub (T404).
 *
 * Cross-object discovery is the eventual job: one search and one tag bar over tools, waypoints,
 * use cases and filters. Until the registry is generated, this screen keeps the shell, the
 * filter vocabulary and the empty state in place.
 */
const TAGS = ['Tools', 'Waypoints', 'Use cases', 'Filters'] as const
type AnnotationTag = (typeof TAGS)[number]

const query = ref('')
const activeTags = ref<AnnotationTag[]>([])

// biome-ignore lint/correctness/noUnusedVariables: used in template
const hasFilters = computed(() => query.value.trim().length > 0 || activeTags.value.length > 0)

// biome-ignore lint/correctness/noUnusedVariables: used in template
function tagId(tag: AnnotationTag): string {
  return tag.toLowerCase().replace(/\s+/g, '-')
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggleTag(tag: AnnotationTag): void {
  activeTags.value = activeTags.value.includes(tag)
    ? activeTags.value.filter((entry) => entry !== tag)
    : [...activeTags.value, tag]
}
</script>

<template>
  <section
    data-testid="annotation-registry"
    class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
  >
    <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Annotations</h3>
    <p class="mt-2 max-w-prose text-xs text-gray-700">
      Cross-object search over annotated tools, waypoints, use cases and filters. One query and
      one tag bar will find where a name, category or URI scheme is declared.
    </p>

    <div
      role="group"
      aria-label="Annotation types"
      class="mt-3 flex flex-wrap items-center gap-1"
    >
      <button
        v-for="tag in TAGS"
        :key="tag"
        type="button"
        :data-testid="`annotation-filter-${tagId(tag)}`"
        :aria-pressed="activeTags.includes(tag)"
        class="rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
        :class="
          activeTags.includes(tag)
            ? 'border-blue-400 bg-blue-50/70 text-blue-700'
            : 'border-gray-300 bg-white text-gray-600 hover:text-gray-900'
        "
        @click="toggleTag(tag)"
      >
        {{ tag }}
      </button>
    </div>

    <label class="mt-3 block">
      <span class="sr-only">Search annotations</span>
      <input
        v-model="query"
        type="search"
        data-testid="annotation-search"
        placeholder="Search annotations…"
        aria-label="Search annotations"
        class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
      />
    </label>

    <p
      data-testid="annotation-empty"
      class="mt-3 rounded border border-dashed border-gray-300 bg-white px-3 py-4 text-xs text-gray-500"
    >
      No annotations loaded — T404
    </p>
    <p v-if="hasFilters" class="mt-2 text-[11px] text-gray-400">
      Filters are staged for the generated registry.
    </p>

    <p class="mt-3 text-[11px] text-gray-500">
      Tracked as T404 in docs/kanban.md — this screen is a stub.
    </p>
  </section>
</template>
