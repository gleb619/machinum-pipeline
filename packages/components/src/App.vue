<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import {
  type PipelineInfo,
  type RouterDashboard,
  type RouterLog,
  type RouterPool,
  type RunInfo,
  listPipelines,
  listRuns,
  fetchRouterPanel as loadRouterPanel,
  pauseRun as pauseRunRequest,
  resumeRun as resumeRunRequest,
  startRun as startRunRequest,
} from './lib/api'
import { BUTTONS, TEXT, clock, money, stateColor, stateLabel } from './lib/contract'

type Tab = 'pipelines' | 'runs' | 'router'

const ROUTER_TOKEN_KEY = 'mt-router-token'

const pipelines = ref<PipelineInfo[]>([])
const runs = ref<RunInfo[]>([])
const activeTab = ref<Tab>('pipelines')
const loading = ref(true)
const error = ref<string | null>(null)
const toast = ref<string | null>(null)
const routerToken = ref(readRouterToken())
const routerLoading = ref(false)
const routerError = ref<string | null>(null)
const dashboard = ref<RouterDashboard | null>(null)
const pool = ref<RouterPool | null>(null)
const routerLogs = ref<RouterLog[]>([])

function readRouterToken(): string {
  try {
    return sessionStorage.getItem(ROUTER_TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function persistRouterToken(): void {
  try {
    const token = routerToken.value.trim()
    if (token) sessionStorage.setItem(ROUTER_TOKEN_KEY, token)
    else sessionStorage.removeItem(ROUTER_TOKEN_KEY)
  } catch {
    // Private mode / disabled storage: the in-memory ref still works for this tab.
  }
}

async function fetchPipelines() {
  loading.value = true
  error.value = null
  try {
    pipelines.value = await listPipelines()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load pipelines'
  } finally {
    loading.value = false
  }
}

async function fetchRuns() {
  const next = await listRuns()
  if (next) runs.value = next
}

async function fetchRouterPanel() {
  routerLoading.value = true
  routerError.value = null
  try {
    const panel = await loadRouterPanel(routerToken.value)
    dashboard.value = panel.dashboard
    pool.value = panel.pool
    routerLogs.value = panel.logs
  } catch (err) {
    routerError.value = err instanceof Error ? err.message : 'Failed to load router status'
  } finally {
    routerLoading.value = false
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function startRun(declared: string) {
  toast.value = null
  try {
    const data = await startRunRequest(declared)
    toast.value = `Run started: ${data.runId}`
    await fetchRuns()
  } catch (err) {
    toast.value = `Error: ${err instanceof Error ? err.message : 'Unknown'}`
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function pauseRun(runId: string) {
  toast.value = null
  try {
    await pauseRunRequest(runId)
    toast.value = `Run ${runId} paused`
    await fetchRuns()
  } catch (err) {
    toast.value = `Error: ${err instanceof Error ? err.message : 'Unknown'}`
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function resumeRun(runId: string) {
  toast.value = null
  try {
    await resumeRunRequest(runId)
    toast.value = `Run ${runId} resumed`
    await fetchRuns()
  } catch (err) {
    toast.value = `Error: ${err instanceof Error ? err.message : 'Unknown'}`
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function clearToast() {
  toast.value = null
}

watch(activeTab, (tab) => {
  if (tab === 'router') void fetchRouterPanel()
})

onMounted(() => {
  fetchPipelines()
  fetchRuns()
})
</script>

<template>
  <div class="min-h-screen bg-gray-50 text-gray-900">
    <div class="max-w-4xl mx-auto px-4 py-8">
      <header class="mb-8">
        <div class="flex items-center justify-between">
          <h1 class="text-2xl font-bold tracking-tight text-gray-900">Mt — Pipeline Admin</h1>
          <nav class="flex gap-4 text-sm">
            <button
              class="transition-colors"
              :class="activeTab === 'pipelines' ? 'text-gray-950 font-medium' : 'text-blue-400 hover:opacity-80'"
              @click="activeTab = 'pipelines'"
            >Pipelines</button>
            <button
              class="transition-colors"
              :class="activeTab === 'runs' ? 'text-gray-950 font-medium' : 'text-blue-400 hover:opacity-80'"
              @click="activeTab = 'runs'"
            >Runs</button>
            <button
              class="transition-colors"
              :class="activeTab === 'router' ? 'text-gray-950 font-medium' : 'text-blue-400 hover:opacity-80'"
              @click="activeTab = 'router'"
            >Router</button>
          </nav>
        </div>
      </header>

      <!-- Toast -->
      <div
        v-if="toast"
        class="mb-6 rounded-lg border px-4 py-3 text-sm flex items-center justify-between"
        :class="toast.startsWith('Error') ? 'border-red-300 bg-red-50 text-red-400' : 'border-green-300 bg-green-50 text-green-400'"
      >
        <span>{{ toast }}</span>
        <button
          class="ml-4 text-current opacity-60 hover:opacity-100 font-mono text-lg leading-none"
          @click="clearToast"
        >&times;</button>
      </div>

      <!-- Pipelines Tab -->
      <div v-if="activeTab === 'pipelines'">
        <div v-if="loading" class="text-gray-500 text-sm animate-pulse">{{ TEXT.loadingPipelines }}</div>

        <div v-else-if="error" class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400">
          {{ error }}
          <button class="ml-4 underline hover:opacity-80" @click="fetchPipelines">Retry</button>
        </div>

        <div v-else-if="pipelines.length === 0" class="text-gray-600 text-sm">
          {{ TEXT.noPipelines }}
        </div>

        <ul v-else class="space-y-2">
          <li
            v-for="pipe in pipelines"
            :key="pipe.declared"
            class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-3 hover:border-gray-400 transition-colors"
          >
            <div class="min-w-0 flex-1">
              <code class="text-sm text-gray-800 font-mono truncate block">{{ pipe.declared }}</code>
              <span class="text-xs text-gray-500 mt-0.5 block truncate">{{ pipe.path }}</span>
            </div>
            <button
              class="ml-4 shrink-0 rounded-md bg-green-400 px-4 py-1.5 text-sm font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
              @click="startRun(pipe.declared)"
            >{{ BUTTONS.run }}</button>
          </li>
        </ul>
      </div>

      <!-- Runs Tab -->
      <div v-if="activeTab === 'runs'">
        <div v-if="runs.length === 0" class="text-gray-600 text-sm">
          No runs yet. Start one from the <button class="underline text-blue-400 hover:opacity-80" @click="activeTab = 'pipelines'">Pipelines</button> tab.
        </div>

        <ul v-else class="space-y-2">
          <li
            v-for="run in runs"
            :key="run.id"
            class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-3 hover:border-gray-400 transition-colors"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <code class="text-sm text-gray-800 font-mono truncate">{{ run.id }}</code>
                <span class="text-xs font-medium uppercase" :class="stateColor(run.state)">{{ stateLabel(run.state) }}</span>
              </div>
              <span v-if="run.started" class="text-xs text-gray-500 mt-0.5 block">{{ run.started }}</span>
            </div>
            <div class="flex gap-2 ml-4 shrink-0">
              <button
                v-if="run.state === 'running'"
                class="rounded-md bg-yellow-400 px-3 py-1.5 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
                @click="pauseRun(run.id)"
              >{{ BUTTONS.pause }}</button>
              <button
                v-if="run.state === 'paused'"
                class="rounded-md bg-green-400 px-3 py-1.5 text-xs font-medium text-gray-50 hover:opacity-90 active:opacity-80 transition-opacity"
                @click="resumeRun(run.id)"
              >{{ BUTTONS.resume }}</button>
            </div>
          </li>
        </ul>
      </div>

      <!-- Router Tab -->
      <div v-if="activeTab === 'router'">
        <div class="mb-4 rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
          <label for="router-token" class="text-xs uppercase tracking-wide text-gray-600">Router token</label>
          <input
            id="router-token"
            v-model="routerToken"
            type="password"
            autocomplete="off"
            placeholder="MT_ROUTER_TOKEN (optional)"
            class="mt-1 block w-full rounded-md border border-gray-400 bg-gray-100 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-500 focus:border-blue-400 focus:ring-2 focus:ring-blue-400/30 focus:ring-offset-2 focus:ring-offset-gray-50 focus:outline-none"
            @change="persistRouterToken"
          >
          <p class="mt-1 text-xs text-gray-500">Kept in this tab only; never added to URLs or logs.</p>
        </div>

        <div v-if="routerLoading" class="text-gray-500 text-sm animate-pulse">{{ TEXT.loadingRouter }}</div>

        <div v-else-if="routerError" class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400">
          {{ routerError }}
          <button class="ml-4 underline hover:opacity-80" @click="fetchRouterPanel">Retry</button>
        </div>

        <template v-else>
          <div v-if="dashboard" class="grid gap-4 sm:grid-cols-3">
            <section class="rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
              <h2 class="text-xs uppercase tracking-wide text-gray-600">Today</h2>
              <p class="mt-1 text-lg font-semibold text-gray-900">{{ money(dashboard.today.totalCost) }}</p>
              <p class="text-xs text-gray-500">{{ dashboard.today.calls }} calls</p>
            </section>
            <section class="rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
              <h2 class="text-xs uppercase tracking-wide text-gray-600">Month</h2>
              <p class="mt-1 text-lg font-semibold text-gray-900">{{ money(dashboard.month.totalCost) }}</p>
              <p class="text-xs text-gray-500">{{ dashboard.month.calls }} calls</p>
            </section>
            <section class="rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
              <h2 class="text-xs uppercase tracking-wide text-gray-600">Daily budget</h2>
              <p class="mt-1 text-lg font-semibold text-gray-900">{{ money(dashboard.budgetRemaining) }}</p>
              <p class="text-xs text-gray-500">of {{ money(dashboard.budgetLimit) }} left</p>
            </section>
          </div>

          <section v-if="pool" class="mt-6 rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
            <div class="flex items-center justify-between gap-3">
              <h2 class="text-xs uppercase tracking-wide text-gray-600">Pool</h2>
              <span
                v-if="pool.mockMode"
                class="rounded bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-400"
              >MOCK</span>
            </div>
            <p class="mt-1 text-sm text-gray-700">
              {{ pool.activeKeys }} / {{ pool.totalKeys }} active
              <span class="text-gray-500">
                · {{ pool.rateLimitedKeys }} rate limited · {{ pool.blockedKeys }} blocked
              </span>
            </p>
            <ul v-if="pool.upstreams.length > 0" class="mt-2 space-y-1 text-xs text-gray-500">
              <li v-for="upstream in pool.upstreams" :key="upstream.name">
                <span class="font-mono text-gray-800">{{ upstream.name }}</span>
                ({{ upstream.kind }}{{ upstream.keyless ? ', keyless' : '' }})
                · {{ upstream.available }} / {{ upstream.total }} active
              </li>
            </ul>
          </section>

          <section class="mt-6">
            <h2 class="mb-2 text-xs uppercase tracking-wide text-gray-600">Recent calls</h2>
            <div v-if="routerLogs.length === 0" class="text-gray-600 text-sm">
              {{ TEXT.noRouterCalls }}
            </div>
            <ul v-else class="space-y-2">
              <li
                v-for="(entry, index) in routerLogs"
                :key="`${entry.timestamp}-${index}`"
                class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-2 text-sm"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <code class="truncate font-mono text-gray-800">{{ entry.model }}</code>
                    <span v-if="entry.client" class="text-xs text-gray-500">{{ entry.client }}</span>
                  </div>
                  <span class="text-xs text-gray-500">
                    {{ clock(entry.timestamp) }} · {{ entry.promptTokens + entry.completionTokens }} tokens
                  </span>
                </div>
                <span class="ml-4 shrink-0 font-mono text-xs text-gray-700">{{ money(entry.cost) }}</span>
              </li>
            </ul>
          </section>
        </template>
      </div>
    </div>
  </div>
</template>
