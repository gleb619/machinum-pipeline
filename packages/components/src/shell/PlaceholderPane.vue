<script setup lang="ts">
/** Placeholder for the panes that land in T267 (editor) and T309 (run detail). */
defineProps<{ label: string }>()
</script>

<template>
  <div class="text-sm text-gray-500">{{ label }}</div>
</template>
