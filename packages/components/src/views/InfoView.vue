<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { clock } from '../lib/contract'
import { type InfoDocument, fetchInfo } from '../lib/info-api'

/**
 * `mt info` in the workspace (layout.md §10.2 follow-up).
 *
 * Read-only cards for project/config/state/runs/secrets/runtime. The server masks credential
 * values before they ever reach the browser; this view only renders what `/api/info` returns.
 */
const info = ref<InfoDocument | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

// biome-ignore lint/correctness/noUnusedVariables: used in template
const configJson = computed(() => (info.value ? JSON.stringify(info.value.config, null, 2) : ''))

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    info.value = await fetchInfo()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load project info'
  } finally {
    loading.value = false
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function bytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function stateSummary(runs: InfoDocument['state']['runs']): string {
  const states = Object.entries(runs.byState)
    .map(([state, count]) => `${state} ${count}`)
    .join(' · ')
  return states === '' ? 'no runs' : states
}

onMounted(load)
</script>

<template>
  <div data-testid="info-view" class="space-y-3">
    <div v-if="loading" class="space-y-2" data-testid="info-loading" aria-busy="true">
      <div class="h-5 w-40 animate-pulse rounded bg-gray-200" />
      <div class="h-20 animate-pulse rounded-lg bg-gray-200" />
      <div class="h-20 animate-pulse rounded-lg bg-gray-200" />
      <div class="h-20 animate-pulse rounded-lg bg-gray-200" />
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="info-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="info-retry" @click="load">
        Retry
      </button>
    </div>

    <template v-else-if="info">
      <p v-if="info.warnings.length > 0" class="text-xs text-amber-600">
        {{ info.warnings.length }} warning{{ info.warnings.length === 1 ? '' : 's' }} while reading
        the project state.
      </p>

      <div class="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <section
          data-testid="info-project"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Project</h3>
          <dl class="mt-2 space-y-1 text-xs">
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Name</dt>
              <dd class="min-w-0 truncate font-mono text-gray-800">{{ info.project.name }}</dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Root</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">{{ info.project.root }}</dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Config</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">
                {{ info.project.configPath }}
                <span :class="info.project.configExists ? 'text-green-600' : 'text-red-500'">{{
                  info.project.configExists ? 'present' : 'missing'
                }}</span>
              </dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Imports</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">
                {{ info.project.imports.length > 0 ? info.project.imports.join(', ') : 'none' }}
              </dd>
            </div>
          </dl>
        </section>

        <section
          data-testid="info-state"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">State</h3>
          <dl class="mt-2 space-y-1 text-xs">
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Root</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">{{ info.state.root }}</dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Size</dt>
              <dd class="font-mono text-gray-800">
                {{ bytes(info.state.totalBytes) }}
                <span v-if="!info.state.exists" class="text-gray-400">(not created yet)</span>
              </dd>
            </div>
          </dl>
          <ul class="mt-2 flex flex-wrap gap-1">
            <li
              v-for="entry in info.state.entries"
              :key="entry.name"
              class="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-gray-600"
            >
              {{ entry.name }} · {{ bytes(entry.bytes) }}
            </li>
            <li v-if="info.state.entries.length === 0" class="text-[11px] text-gray-500">
              No state entries.
            </li>
          </ul>
        </section>

        <section
          data-testid="info-runs"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Runs</h3>
          <p class="mt-1 text-xs text-gray-700">
            {{ info.state.runs.total }} total
            <span class="text-gray-500">· {{ stateSummary(info.state.runs) }}</span>
          </p>
          <p v-if="info.state.runs.latest" class="mt-1 truncate font-mono text-[11px] text-gray-600">
            latest {{ info.state.runs.latest.runId.slice(0, 8) }} ·
            {{ info.state.runs.latest.state }} ·
            {{ clock(info.state.runs.latest.startedAt) }}
          </p>
          <ul class="mt-2 space-y-1">
            <li
              v-for="run in info.state.runList.slice(0, 5)"
              :key="run.runId"
              class="flex items-baseline gap-2 font-mono text-[11px]"
            >
              <span class="min-w-0 flex-1 truncate text-gray-700">{{ run.runId }}</span>
              <span class="shrink-0 uppercase text-gray-500">{{ run.state }}</span>
            </li>
            <li v-if="info.state.runList.length === 0" class="text-[11px] text-gray-500">
              No runs yet.
            </li>
          </ul>
        </section>

        <section
          data-testid="info-secrets"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Secrets</h3>
          <dl class="mt-2 space-y-1 text-xs">
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Env file</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">
                {{ info.secrets.envFile }}
                <span :class="info.secrets.envFilePresent ? 'text-green-600' : 'text-gray-400'">{{
                  info.secrets.envFilePresent ? 'present' : 'missing'
                }}</span>
              </dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Vault</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">
                {{ info.secrets.vaultPresent ? 'present' : 'missing' }}
              </dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-20 shrink-0 text-gray-500">Master key</dt>
              <dd class="font-mono text-gray-800">{{ info.secrets.masterKey }}</dd>
            </div>
          </dl>
          <p class="mt-2 text-[10px] text-gray-400">Values are masked; only paths and presence.</p>
        </section>

        <section
          data-testid="info-config"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3 xl:col-span-2"
        >
          <details>
            <summary class="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Effective config (secrets masked)
            </summary>
            <pre
              class="mt-2 max-h-64 overflow-auto rounded border border-gray-200 bg-white p-2 font-mono text-[10px] leading-snug text-gray-700"
              >{{ configJson }}</pre
            >
          </details>
        </section>

        <section
          data-testid="info-runtime"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3 xl:col-span-2"
        >
          <h3 class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Runtime</h3>
          <p class="mt-1 font-mono text-xs text-gray-700">
            {{ info.runtime.node }} · {{ info.runtime.platform }}/{{ info.runtime.arch }}
          </p>
        </section>
      </div>
    </template>
  </div>
</template>
