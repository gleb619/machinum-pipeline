<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import { type McpSurface, fetchMcpSurface } from '../lib/mcp-api'
import { copyText } from '../lib/notifications'

/**
 * MCP screen (T381): the surface `GET /api/mcp` lists — transports, methods, tools, resources,
 * prompts and a copyable client snippet.
 *
 * Nothing here invokes an MCP handler: the catalogue is static, so opening the screen never
 * starts a run or reads a resource. The project shows its disabled state until a client config
 * file registers a server that launches `mt mcp`.
 */
const emit = defineEmits<{ toast: [message: string] }>()

const surface = ref<McpSurface | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

const toolCountLabel = computed(() => {
  const tools = surface.value?.tools ?? []
  return `${tools.length} tool${tools.length === 1 ? '' : 's'}`
})

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    surface.value = await fetchMcpSurface()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load the MCP surface'
  } finally {
    loading.value = false
  }
}

async function copySnippet(): Promise<void> {
  if (!surface.value) return
  const ok = await copyText(surface.value.client.config)
  emit('toast', ok ? 'Copied MCP client config' : 'Clipboard unavailable')
}

onMounted(load)
</script>

<template>
  <div data-testid="mcp-view" class="space-y-3">
    <div v-if="loading" class="text-gray-500 text-sm animate-pulse" data-testid="mcp-loading">
      {{ TEXT.loadingMcp }}
    </div>

    <div
      v-else-if="error"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="mcp-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="mcp-retry" @click="load">
        Retry
      </button>
    </div>

    <template v-else-if="surface">
      <header
        data-testid="mcp-status"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-300 bg-gray-100/70 px-3 py-2"
      >
        <div class="flex items-baseline gap-2">
          <h3 class="font-mono text-sm text-gray-900">{{ surface.server.name }}</h3>
          <span class="text-[11px] text-gray-500">v{{ surface.server.version }}</span>
          <span class="text-[11px] text-gray-500">MCP {{ surface.server.protocolVersion }}</span>
        </div>
        <span
          :data-testid="surface.configured ? 'mcp-configured' : 'mcp-disabled'"
          class="rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase"
          :class="
            surface.configured
              ? 'border-green-400 bg-green-50 text-green-700'
              : 'border-amber-400 bg-amber-50 text-amber-700'
          "
        >
          {{ surface.configured ? 'configured' : 'not configured' }}
        </span>
      </header>

      <p
        v-if="!surface.configured"
        data-testid="mcp-disabled-notice"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        MCP server is not configured for this project. Add the snippet below to a client config,
        or commit one of <code class="font-mono">.mcp.json</code>,
        <code class="font-mono">.vscode/mcp.json</code> or
        <code class="font-mono">.cursor/mcp.json</code>.
      </p>

      <p
        v-else
        data-testid="mcp-config-files"
        class="rounded border border-green-300 bg-green-50 px-3 py-2 text-[11px] text-green-800"
      >
        Client config found: {{ surface.configFiles.join(', ') }}
      </p>

      <ul
        v-if="surface.configWarnings.length > 0"
        data-testid="mcp-config-warnings"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        <li v-for="warning in surface.configWarnings" :key="warning">{{ warning }}</li>
      </ul>

      <section class="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <div class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Transports</h4>
          <ul class="mt-1 space-y-1">
            <li
              v-for="transport in surface.transports"
              :key="transport.kind"
              :data-testid="`mcp-transport-${slug(transport.kind)}`"
              class="rounded border border-gray-300 bg-white px-2 py-1.5"
            >
              <div class="flex items-baseline justify-between gap-2">
                <code class="font-mono text-[11px] text-gray-800">{{ transport.kind }}</code>
                <span class="text-[10px] text-gray-500">{{
                  transport.default ? 'default' : 'optional'
                }}</span>
              </div>
              <p class="mt-0.5 font-mono text-[10px] text-gray-600">{{ transport.command }}</p>
              <p class="mt-0.5 text-[11px] text-gray-600">{{ transport.description }}</p>
            </li>
          </ul>
        </div>

        <div class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Methods</h4>
          <ul class="mt-1 space-y-1">
            <li
              v-for="method in surface.methods"
              :key="method.method"
              :data-testid="`mcp-method-${slug(method.method)}`"
              class="rounded border border-gray-300 bg-white px-2 py-1.5"
            >
              <code class="font-mono text-[11px] text-gray-800">{{ method.method }}</code>
              <p class="mt-0.5 text-[11px] text-gray-600">{{ method.description }}</p>
            </li>
          </ul>
        </div>
      </section>

      <section class="flex flex-wrap items-center gap-2" data-testid="mcp-capabilities">
        <span class="text-[10px] uppercase tracking-wide text-gray-400">Capabilities</span>
        <span
          v-for="(advertised, name) in surface.capabilities"
          :key="name"
          :data-testid="`mcp-capability-${name}`"
          class="rounded-full border px-2 py-0.5 text-[10px]"
          :class="
            advertised
              ? 'border-green-400 bg-green-50 text-green-700'
              : 'border-gray-300 bg-white text-gray-500'
          "
        >
          {{ name }}: {{ advertised ? 'advertised' : 'not advertised' }}
        </span>
      </section>

      <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">
          Tools · {{ toolCountLabel }}
        </h4>
        <ul class="mt-1 space-y-1">
          <li
            v-for="tool in surface.tools"
            :key="tool.name"
            :data-testid="`mcp-tool-${slug(tool.name)}`"
            class="rounded border border-gray-300 bg-white px-2 py-1.5"
          >
            <code class="font-mono text-[11px] text-gray-800">{{ tool.name }}</code>
            <p class="mt-0.5 text-[11px] text-gray-600">{{ tool.description }}</p>
            <ul v-if="tool.args.length > 0" class="mt-1 space-y-0.5" data-testid="mcp-tool-args">
              <li
                v-for="arg in tool.args"
                :key="arg.name"
                class="text-[10px] text-gray-500"
              >
                <code class="font-mono">{{ arg.name }}</code>
                <template v-if="arg.required"> · required</template> · {{ arg.type }} ·
                {{ arg.description }}
              </li>
            </ul>
          </li>
        </ul>
      </section>

      <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Resources</h4>
        <ul class="mt-1 space-y-1">
          <li
            v-for="resource in surface.resources"
            :key="resource.uri"
            :data-testid="`mcp-resource-${slug(resource.name)}`"
            class="rounded border border-gray-300 bg-white px-2 py-1.5"
          >
            <code class="font-mono text-[11px] text-gray-800">{{ resource.uri }}</code>
            <p class="mt-0.5 text-[11px] text-gray-600">
              {{ resource.description }} <span class="text-gray-400">· {{ resource.mimeType }}</span>
            </p>
          </li>
        </ul>
      </section>

      <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
        <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Prompts</h4>
        <p
          v-if="surface.prompts.length === 0"
          data-testid="mcp-prompts-empty"
          class="mt-1 text-[11px] text-gray-500"
        >
          No prompts advertised. This server exposes tools and resources only.
        </p>
        <ul v-else class="mt-1 space-y-1">
          <li
            v-for="prompt in surface.prompts"
            :key="prompt.name"
            :data-testid="`mcp-prompt-${slug(prompt.name)}`"
            class="rounded border border-gray-300 bg-white px-2 py-1.5"
          >
            <code class="font-mono text-[11px] text-gray-800">{{ prompt.name }}</code>
            <p class="mt-0.5 text-[11px] text-gray-600">{{ prompt.description }}</p>
          </li>
        </ul>
      </section>

      <section class="rounded-lg border border-gray-300 bg-gray-100/70 p-3">
        <div class="flex items-baseline justify-between gap-2">
          <h4 class="text-[10px] uppercase tracking-wide text-gray-400">Client snippet</h4>
          <span data-testid="mcp-snippet-path" class="font-mono text-[10px] text-gray-500">{{
            surface.client.path
          }}</span>
        </div>
        <pre
          data-testid="mcp-snippet"
          class="mt-1 overflow-x-auto rounded border border-gray-300 bg-white p-2 font-mono text-[10px] text-gray-700"
          >{{ surface.client.config }}</pre
        >
        <button
          type="button"
          data-testid="mcp-copy"
          class="mt-2 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-100"
          @click="copySnippet"
        >
          Copy config
        </button>
      </section>
    </template>
  </div>
</template>
