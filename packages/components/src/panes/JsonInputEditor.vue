<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Compact monospace JSON editor: a textarea with a static line-number gutter and JSON validation
 * on blur / explicit {@link validate}. No editor dependency.
 */
const props = defineProps<{
  modelValue: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const error = ref<string | null>(null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const lineNumbers = computed(() => {
  const count = props.modelValue.split('\n').length
  return Array.from({ length: Math.max(1, count) }, (_, index) => index + 1)
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value)
}

function validate(): boolean {
  try {
    JSON.parse(props.modelValue)
    error.value = null
    return true
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Invalid JSON'
    return false
  }
}

defineExpose({ validate })
</script>

<template>
  <div data-testid="json-input-editor" class="flex flex-col gap-1">
    <div class="flex max-h-52 overflow-hidden rounded border border-gray-300 bg-white font-mono text-[11px]">
      <pre
        aria-hidden="true"
        class="m-0 shrink-0 select-none overflow-hidden border-r border-gray-200 bg-gray-50 px-1.5 py-1 text-right text-gray-400"
      >{{ lineNumbers.join('\n') }}</pre>
      <textarea
        :value="modelValue"
        data-testid="json-input-editor-textarea"
        spellcheck="false"
        rows="8"
        class="min-h-[9rem] w-full resize-y bg-white px-1.5 py-1 font-mono text-[11px] text-gray-800 outline-none"
        @input="onInput"
        @blur="validate"
      />
    </div>
    <p
      v-if="error"
      data-testid="json-input-error"
      role="alert"
      class="text-[11px] text-red-600"
    >
      {{ error }}
    </p>
  </div>
</template>
