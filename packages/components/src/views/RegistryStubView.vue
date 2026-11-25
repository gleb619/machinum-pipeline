<script setup lang="ts">
/**
 * Shared placeholder for the six registry screens (T376-T381).
 *
 * Native styling only: the real screens replace the card, not the shell around it.
 */
withDefaults(
  defineProps<{
    title: string
    taskId: string
    summary: string
    bullets?: string[]
  }>(),
  { bullets: () => [] },
)
</script>

<template>
  <section
    data-testid="registry-stub"
    class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
  >
    <h3
      data-testid="registry-stub-title"
      class="text-[11px] font-semibold uppercase tracking-wide text-gray-500"
    >
      {{ title }}
    </h3>
    <p class="mt-2 text-xs text-gray-700">{{ summary }}</p>
    <ul v-if="bullets.length > 0" class="mt-2 list-disc space-y-0.5 pl-4 text-xs text-gray-600">
      <li v-for="bullet in bullets" :key="bullet">{{ bullet }}</li>
    </ul>
    <p class="mt-3 text-[11px] text-gray-500">
      Tracked as {{ taskId }} in docs/kanban.md — this screen is a stub.
    </p>
  </section>
</template>
