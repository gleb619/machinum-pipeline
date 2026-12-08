<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import { copyText } from '../lib/notifications'
import { type SkillSurface, fetchSkillSurface } from '../lib/skill-api'
import type { ViewName } from '../workspace/routes'

const emit = defineEmits<{ 'open-screen': [name: ViewName] }>()

const surface = ref<SkillSurface | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const copiedTarget = ref<string | null>(null)

const driftLabel = computed(() => {
  switch (surface.value?.drift.status) {
    case 'ok':
      return 'in sync'
    case 'drift':
      return 'drift'
    default:
      return 'unknown'
  }
})

const driftClass = computed(() => {
  switch (surface.value?.drift.status) {
    case 'ok':
      return 'border-green-400 bg-green-50 text-green-700'
    case 'drift':
      return 'border-red-400 bg-red-50 text-red-700'
    default:
      return 'border-amber-400 bg-amber-50 text-amber-700'
  }
})

const sourceKindLabel = computed(() =>
  surface.value?.sourceKind === 'bundled' ? 'bundled copy' : 'repository document',
)

let loadSequence = 0

async function load(): Promise<void> {
  const sequence = ++loadSequence
  loading.value = true
  error.value = null
  try {
    const next = await fetchSkillSurface()
    if (sequence === loadSequence) surface.value = next
  } catch (failure) {
    if (sequence === loadSequence) {
      error.value = failure instanceof Error ? failure.message : 'Failed to load the agent skill'
    }
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function copyInstall(name: string, command: string): Promise<void> {
  copiedTarget.value = (await copyText(command)) ? name : null
}

onMounted(load)
</script>

<template>
  <section data-testid="sidebar-skill-panel" class="space-y-2 px-3 py-2">
    <p class="text-xs text-gray-500">Skill source, install targets and drift status.</p>

    <p
      v-if="loading"
      data-testid="sidebar-skill-loading"
      class="animate-pulse py-1 text-xs text-gray-500"
    >
      {{ TEXT.loadingSkill }}
    </p>

    <div
      v-else-if="error"
      data-testid="sidebar-skill-error"
      class="rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] text-red-600"
    >
      {{ error }}
      <button
        type="button"
        data-testid="sidebar-skill-retry"
        class="ml-2 underline hover:opacity-80"
        @click="load"
      >
        Retry
      </button>
    </div>

    <p
      v-else-if="!surface"
      data-testid="sidebar-skill-empty"
      class="py-1 text-xs text-gray-500"
    >
      The skill document is not available in this build.
    </p>

    <template v-else>
      <p
        v-if="!surface.available"
        data-testid="sidebar-skill-empty"
        class="py-1 text-xs text-gray-500"
      >
        The skill document is not available in this build.
      </p>

      <div
        data-testid="sidebar-skill-status"
        class="flex flex-wrap items-baseline justify-between gap-1 rounded border border-gray-200 bg-white px-2 py-1"
      >
        <span class="font-mono text-[11px] text-gray-800">{{ surface.source }}</span>
        <span
          data-testid="sidebar-skill-source-kind"
          class="rounded-full border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-500"
        >
          {{ sourceKindLabel }}
        </span>
        <span v-if="surface.version" class="text-[10px] text-gray-500">
          v{{ surface.version }}
        </span>
        <span
          data-testid="sidebar-skill-drift"
          class="rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase"
          :class="driftClass"
        >
          {{ driftLabel }}
        </span>
      </div>

      <p data-testid="sidebar-skill-drift-detail" class="text-[10px] text-gray-500">
        {{ surface.drift.detail }}
      </p>

      <ul data-testid="sidebar-skill-targets" class="space-y-1">
        <li
          v-for="target in surface.installTargets"
          :key="target.name"
          class="rounded border border-gray-200 bg-white px-2 py-1"
        >
          <div class="flex items-center justify-between gap-2">
            <code class="font-mono text-[11px] text-gray-800">{{ target.name }}</code>
            <button
              type="button"
              :data-testid="`sidebar-skill-copy-${target.name}`"
              class="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-700 hover:bg-gray-100"
              @click="copyInstall(target.name, target.command)"
            >
              {{ copiedTarget === target.name ? 'Copied' : 'Copy' }}
            </button>
          </div>
          <p class="truncate font-mono text-[10px] text-gray-500" :title="target.command">
            {{ target.command }}
          </p>
        </li>
      </ul>

    </template>

    <button
      type="button"
      data-testid="sidebar-skill-open"
      class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
      @click="emit('open-screen', 'skill')"
    >
      Open Skill
    </button>
  </section>
</template>
