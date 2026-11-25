<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { type RouterDashboard, type RouterLog, type RouterPool, fetchRouterPanel } from '../lib/api'
import { TEXT, clock, money } from '../lib/contract'

const ROUTER_TOKEN_KEY = 'mt-router-token'

const routerToken = ref(readRouterToken())
const loading = ref(true)
const error = ref<string | null>(null)
const dashboard = ref<RouterDashboard | null>(null)
const pool = ref<RouterPool | null>(null)
const logs = ref<RouterLog[]>([])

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

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const panel = await fetchRouterPanel(routerToken.value)
    dashboard.value = panel.dashboard
    pool.value = panel.pool
    logs.value = panel.logs
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load router status'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div data-testid="router-view">
    <div class="mb-4 rounded-lg border border-gray-300 bg-gray-100 px-4 py-3">
      <label for="router-token" class="text-xs uppercase tracking-wide text-gray-600">Router token</label>
      <input
        id="router-token"
        v-model="routerToken"
        data-testid="router-token-input"
        type="password"
        autocomplete="off"
        placeholder="MT_ROUTER_TOKEN (optional)"
        class="mt-1 block w-full rounded-md border border-gray-400 bg-gray-100 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-500 focus:border-blue-400 focus:ring-2 focus:ring-blue-400/30 focus:ring-offset-2 focus:ring-offset-gray-50 focus:outline-none"
        @change="persistRouterToken"
      >
      <p class="mt-1 text-xs text-gray-500">Kept in this tab only; never added to URLs or logs.</p>
    </div>

    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="router-loading">
      {{ TEXT.loadingRouter }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="router-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="router-refresh" @click="load">
        Retry
      </button>
    </div>

    <template v-else>
      <div v-if="dashboard" class="grid gap-4 sm:grid-cols-3" data-testid="router-dashboard">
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

      <section
        v-if="pool"
        class="mt-6 rounded-lg border border-gray-300 bg-gray-100 px-4 py-3"
        data-testid="router-pool"
      >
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

      <section class="mt-6" data-testid="router-logs">
        <h2 class="mb-2 text-xs uppercase tracking-wide text-gray-600">Recent calls</h2>
        <div v-if="logs.length === 0" class="text-gray-600 text-sm" data-testid="router-logs-empty">
          {{ TEXT.noRouterCalls }}
        </div>
        <ul v-else class="space-y-2">
          <li
            v-for="(entry, index) in logs"
            :key="`${entry.timestamp}-${index}`"
            class="flex items-center justify-between rounded-lg border border-gray-300 bg-gray-100/70 px-4 py-2 text-sm"
            :data-testid="`router-log-row-${index}`"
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
</template>
