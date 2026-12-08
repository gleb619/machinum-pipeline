<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import { type McpSurface, fetchMcpSurface } from '../lib/mcp-api'
import type { ViewName } from '../workspace/routes'

const emit = defineEmits<{ 'open-screen': [name: ViewName] }>()

const surface = ref<McpSurface | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

const hasData = computed(() => {
  const value = surface.value
  if (!value) return false
  return (
    value.transports.length > 0 ||
    value.tools.length > 0 ||
    value.resources.length > 0 ||
    value.prompts.length > 0
  )
})

let loadSequence = 0

async function load(): Promise<void> {
  const sequence = ++loadSequence
  loading.value = true
  error.value = null
  try {
    const next = await fetchMcpSurface()
    if (sequence === loadSequence) surface.value = next
  } catch (failure) {
    if (sequence === loadSequence) {
      error.value = failure instanceof Error ? failure.message : 'Failed to load the MCP surface'
    }
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <section data-testid="sidebar-mcp-panel" class="space-y-2 px-3 py-2">
    <p class="text-xs text-gray-500">MCP transports, tools, resources and prompts at a glance.</p>

    <p
      v-if="loading"
      data-testid="sidebar-mcp-loading"
      class="animate-pulse py-1 text-xs text-gray-500"
    >
      {{ TEXT.loadingMcp }}
    </p>

    <div
      v-else-if="error"
      data-testid="sidebar-mcp-error"
      class="rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] text-red-600"
    >
      {{ error }}
      <button
        type="button"
        data-testid="sidebar-mcp-retry"
        class="ml-2 underline hover:opacity-80"
        @click="load"
      >
        Retry
      </button>
    </div>

    <template v-else>
      <p
        v-if="!surface || !hasData"
        data-testid="sidebar-mcp-empty"
        class="py-1 text-xs text-gray-500"
      >
        No MCP transports, tools, resources or prompts are listed.
      </p>

      <template v-if="surface">
        <div
          data-testid="sidebar-mcp-status"
          class="flex flex-wrap items-baseline justify-between gap-1 rounded border border-gray-200 bg-white px-2 py-1"
        >
          <span class="font-mono text-[11px] text-gray-800">{{ surface.server.name }}</span>
          <span class="text-[10px] text-gray-500">v{{ surface.server.version }}</span>
          <span
            class="rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase"
            :class="
              surface.configured
                ? 'border-green-400 bg-green-50 text-green-700'
                : 'border-amber-400 bg-amber-50 text-amber-700'
            "
          >
            {{ surface.configured ? 'configured' : 'not configured' }}
          </span>
        </div>

        <ul
          v-if="surface.configWarnings.length > 0"
          data-testid="sidebar-mcp-config-warnings"
          class="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] text-amber-700"
        >
          <li v-for="warning in surface.configWarnings" :key="warning">{{ warning }}</li>
        </ul>

        <section data-testid="sidebar-mcp-transports" class="space-y-1">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">
            Transports · {{ surface.transports.length }}
          </h4>
          <p
            v-for="transport in surface.transports"
            :key="transport.kind"
            class="truncate rounded border border-gray-200 bg-white px-2 py-1 font-mono text-[10px] text-gray-700"
            :title="transport.command"
          >
            {{ transport.kind }} · {{ transport.command }}
          </p>
          <p
            v-if="surface.transports.length === 0"
            data-testid="sidebar-mcp-transports-empty"
            class="text-[10px] text-gray-500"
          >
            None listed.
          </p>
        </section>

        <section data-testid="sidebar-mcp-tools" class="space-y-1">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">
            Tools · {{ surface.tools.length }}
          </h4>
          <p
            v-for="tool in surface.tools"
            :key="tool.name"
            class="truncate rounded border border-gray-200 bg-white px-2 py-1 text-[10px] text-gray-700"
            :title="tool.description"
          >
            {{ tool.name }} · {{ tool.args.length }} args
          </p>
          <p
            v-if="surface.tools.length === 0"
            data-testid="sidebar-mcp-tools-empty"
            class="text-[10px] text-gray-500"
          >
            None listed.
          </p>
        </section>

        <section data-testid="sidebar-mcp-resources" class="space-y-1">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">
            Resources · {{ surface.resources.length }}
          </h4>
          <p
            v-for="resource in surface.resources"
            :key="resource.uri"
            class="truncate rounded border border-gray-200 bg-white px-2 py-1 text-[10px] text-gray-700"
            :title="resource.description"
          >
            {{ resource.name }} · {{ resource.uri }}
          </p>
          <p
            v-if="surface.resources.length === 0"
            data-testid="sidebar-mcp-resources-empty"
            class="text-[10px] text-gray-500"
          >
            None listed.
          </p>
        </section>

        <section data-testid="sidebar-mcp-prompts" class="space-y-1">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">
            Prompts · {{ surface.prompts.length }}
          </h4>
          <p
            v-for="prompt in surface.prompts"
            :key="prompt.name"
            class="truncate rounded border border-gray-200 bg-white px-2 py-1 text-[10px] text-gray-700"
            :title="prompt.description"
          >
            {{ prompt.name }}
          </p>
          <p
            v-if="surface.prompts.length === 0"
            data-testid="sidebar-mcp-prompts-empty"
            class="text-[10px] text-gray-500"
          >
            None listed.
          </p>
        </section>
      </template>

    </template>

    <button
      type="button"
      data-testid="sidebar-mcp-open"
      class="rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100"
      @click="emit('open-screen', 'mcp')"
    >
      Open MCP
    </button>
  </section>
</template>
