<script setup lang="ts">
import { Handle, Position } from '@vue-flow/core'
import type { PropType } from 'vue'
import { computed } from 'vue'
import { KIND_BADGE, type StepNodeData, configLines, isUriName } from './nodes'

const props = defineProps({
  data: {
    type: Object as PropType<StepNodeData>,
    required: true,
  },
  selected: {
    type: Boolean,
    default: false,
  },
})

// biome-ignore lint/correctness/noUnusedVariables: used in template
const badgeClass = computed(() => KIND_BADGE[props.data.kind])
// biome-ignore lint/correctness/noUnusedVariables: used in template
const lines = computed(() => configLines(props.data))
// biome-ignore lint/correctness/noUnusedVariables: used in template
const nameClass = computed(() => (isUriName(props.data.name) ? 'font-mono' : ''))
</script>

<template>
  <div
    class="w-[220px] overflow-hidden rounded-md border bg-gray-100 px-3 py-2 text-left shadow-sm"
    :class="selected ? 'border-blue-400' : 'border-gray-300'"
  >
    <Handle
      type="target"
      :position="Position.Left"
      :connectable="false"
      class="!h-2 !w-2 !border-0 !bg-gray-400"
    />

    <div class="flex items-center gap-1.5">
      <span
        class="shrink-0 rounded border px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        :class="badgeClass"
      >
        {{ data.kind }}
      </span>
      <span
        class="min-w-0 truncate text-xs font-medium text-gray-900"
        :class="nameClass"
        :title="data.name"
      >
        {{ data.name }}
      </span>
    </div>

    <dl v-if="lines.length > 0" class="mt-1.5 space-y-0.5">
      <div v-for="line in lines" :key="line.label" class="flex items-baseline gap-1.5">
        <dt class="shrink-0 text-[10px] uppercase text-gray-500">{{ line.label }}</dt>
        <dd class="min-w-0 truncate font-mono text-[11px] text-gray-700" :title="line.value">
          {{ line.value }}
        </dd>
      </div>
    </dl>

    <Handle
      type="source"
      :position="Position.Right"
      :connectable="false"
      class="!h-2 !w-2 !border-0 !bg-gray-400"
    />
  </div>
</template>
