<script setup lang="ts">
withDefaults(
  defineProps<{
    value?: string
    theme?: string
    language?: string
    dirty?: boolean
    lenses?: readonly unknown[]
  }>(),
  { value: '', theme: '', language: '', dirty: false, lenses: () => [] },
)

defineEmits<{
  cursor: [{ line: number; col: number }]
  'update:value': [text: string]
  change: [text: string]
  save: []
  markers: [count: number]
  'lens-action': [action: unknown]
}>()

function revealLine(_line: number): void {}
function focus(): void {}
function format(): void {}
function find(): void {}
function nextMarker(): void {}

defineExpose({ revealLine, focus, format, find, nextMarker })
</script>

<template>
  <div class="flex h-full items-center justify-center p-4 text-sm text-gray-600">
    Edit this file in the VS Code editor.
  </div>
</template>
