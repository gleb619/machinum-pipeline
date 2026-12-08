<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import { copyText } from '../lib/notifications'
import { type SkillSurface, fetchSkillSurface } from '../lib/skill-api'
import MarkdownLog from '../panes/MarkdownLog.vue'

/**
 * Skill screen (T380): the agent skill `mt skill` prints, the folders it installs into and
 * whether the bundled CLI copy still matches `docs/SKILL.md`.
 *
 * The document is read from the repository, not from the served project: the screen describes the
 * tool itself. Copy buttons never write files; installation stays a CLI action.
 */
const emit = defineEmits<{ toast: [message: string] }>()

const surface = ref<SkillSurface | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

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

const hashLabel = computed(() => surface.value?.hash?.slice(0, 12) ?? '—')

const sizeLabel = computed(() => {
  const bytes = surface.value?.bytes ?? 0
  return `${(bytes / 1024).toFixed(1)} KB`
})

let loadSequence = 0

async function load(): Promise<void> {
  const sequence = ++loadSequence
  loading.value = true
  error.value = null
  try {
    const next = await fetchSkillSurface()
    if (sequence === loadSequence) surface.value = next
  } catch (err) {
    if (sequence === loadSequence) {
      error.value = err instanceof Error ? err.message : 'Failed to load the agent skill'
    }
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function copy(value: string, label: string): Promise<void> {
  const ok = await copyText(value)
  emit('toast', ok ? `Copied ${label}` : 'Clipboard unavailable')
}

onMounted(load)

defineExpose({ load })
</script>

<template>
  <div data-testid="skill-view" class="space-y-3">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="skill-loading">
      {{ TEXT.loadingSkill }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="skill-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="skill-retry" @click="load">
        Retry
      </button>
    </div>

    <template v-else-if="surface">
      <p
        v-if="!surface.available"
        data-testid="skill-unavailable"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        The skill document is not available in this build. Run the screen from the repository, or
        run <code class="font-mono">mt skill</code> to print the bundled copy.
      </p>

      <header
        data-testid="skill-status"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-300 bg-gray-100/70 px-3 py-2"
      >
        <div class="flex flex-wrap items-baseline gap-2">
          <code class="font-mono text-sm text-gray-900">{{ surface.source }}</code>
          <span
            data-testid="skill-source-kind"
            class="rounded-full border border-gray-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-500"
          >
            {{ sourceKindLabel }}
          </span>
          <span v-if="surface.version" class="text-[11px] text-gray-500">
            v{{ surface.version }}
          </span>
          <span class="text-[11px] text-gray-500">{{ sizeLabel }}</span>
          <code class="font-mono text-[10px] text-gray-400">sha256:{{ hashLabel }}</code>
        </div>
        <span
          data-testid="skill-drift"
          class="rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase"
          :class="driftClass"
        >
          {{ driftLabel }}
        </span>
      </header>

      <p data-testid="skill-drift-detail" class="text-[11px] text-gray-600">
        {{ surface.drift.detail }}
      </p>

      <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Install targets</h4>
        <ul class="mt-1 space-y-1">
          <li
            v-for="target in surface.installTargets"
            :key="target.name"
            :data-testid="`skill-target-${target.name}`"
            class="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-300 bg-white px-2 py-1.5"
          >
            <div class="min-w-0">
              <code class="font-mono text-[11px] text-gray-800">{{ target.name }}</code>
              <span class="ml-2 text-[10px] text-gray-500">{{ target.dir }}</span>
              <p class="mt-0.5 font-mono text-[10px] text-gray-600">{{ target.command }}</p>
            </div>
            <button
              type="button"
              :data-testid="`skill-target-copy-${target.name}`"
              class="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
              @click="copy(target.command, `${target.name} command`)"
            >
              Copy
            </button>
          </li>
        </ul>
      </section>

      <section
        v-if="surface.available"
        class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
      >
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Skill document</h4>
          <button
            type="button"
            data-testid="skill-copy"
            class="rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
            @click="copy(surface.text, surface.source)"
          >
            Copy skill
          </button>
        </div>
        <div
          data-testid="skill-md"
          class="mt-2 max-h-[60vh] overflow-auto rounded border border-gray-300 bg-white p-3"
        >
          <MarkdownLog :markdown="surface.text" />
        </div>
      </section>
    </template>
  </div>
</template>
