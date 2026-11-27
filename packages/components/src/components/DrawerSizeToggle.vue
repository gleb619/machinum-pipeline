<script setup lang="ts">
import { type DrawerSize, drawerSizeLabel, nextDrawerSize } from '../lib/drawer-size'

/**
 * Compact header button that cycles a drawer through `sm → md → xl → sm`.
 *
 * Stateless on purpose: the owning drawer owns the size (`useDrawerSize`) and persists it; this
 * button only reports the next mode through `update:size`, so wave-2/3 drawers can reuse it
 * without sharing storage logic.
 */
const props = defineProps<{
  /** Current drawer width mode. */
  size: DrawerSize
}>()

const emit = defineEmits<{
  'update:size': [size: DrawerSize]
}>()

// biome-ignore lint/correctness/noUnusedVariables: used in template
function cycle(): void {
  emit('update:size', nextDrawerSize(props.size))
}
</script>

<template>
  <button
    type="button"
    data-testid="drawer-size-toggle"
    :aria-label="`Drawer size: ${size}`"
    :title="`Drawer size: ${size}`"
    :data-drawer-size="size"
    class="flex h-7 min-w-7 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900"
    @click="cycle"
  >
    <span aria-hidden="true">{{ drawerSizeLabel(size) }}</span>
  </button>
</template>
