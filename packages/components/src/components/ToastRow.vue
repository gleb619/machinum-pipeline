<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ message: string | null }>()
// biome-ignore lint/correctness/noUnusedVariables: used in template
const emit = defineEmits<{ dismiss: [] }>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
const isError = computed(() => props.message?.startsWith('Error') ?? false)
</script>

<template>
  <div
    v-if="message"
    class="mb-6 rounded-lg border px-4 py-3 text-sm flex items-center justify-between"
    :class="
      isError
        ? 'border-red-300 bg-red-50 text-red-400'
        : 'border-green-300 bg-green-50 text-green-400'
    "
  >
    <span data-testid="toast-message">{{ message }}</span>
    <button
      class="ml-4 text-current opacity-60 hover:opacity-100 font-mono text-lg leading-none"
      data-testid="toast-dismiss"
      @click="emit('dismiss')"
    >
      &times;
    </button>
  </div>
</template>
