<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { TEXT } from '../lib/contract'
import {
  type SecretBackendInfo,
  type SecretKeyInfo,
  type SecretsInventory,
  fetchSecrets,
} from '../lib/secrets-api'
import { fileTab, tabToHash } from '../workspace/routes'

/**
 * Vault inventory (T379): one card per secret backend with key names, presence and the config
 * paths that reference each key. Values never appear in the API response, so this screen only
 * renders names and locations.
 */
const inventory = ref<SecretsInventory | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const query = ref('')

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-')
}

function backendId(prefix: string): string {
  return slug(prefix.replace(':', ''))
}

function presenceLabel(present: boolean | null): string {
  if (present === null) return 'unknown'
  return present ? 'present' : 'missing'
}

function presenceClass(present: boolean | null): string {
  if (present === null) return 'text-gray-500'
  return present ? 'text-green-600' : 'text-red-500'
}

function refLabel(file: string, path: string): string {
  return `${file} · ${path}`
}

/** `mt.json` is a readable project file: link it to the read-only file tab. Vault files stay text. */
function refHref(file: string): string | null {
  return file === 'mt.json' ? tabToHash(fileTab(file)) : null
}

function keyText(key: SecretKeyInfo): string {
  const refs = key.references.map((ref) => refLabel(ref.file, ref.path)).join(' ')
  return `${key.name} ${refs}`.toLowerCase()
}

function matchesBackend(backend: SecretBackendInfo, needle: string): boolean {
  return `${backend.prefix} ${backend.label} ${backend.description} ${backend.location}`
    .toLowerCase()
    .includes(needle)
}

const filteredBackends = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const backends = inventory.value?.backends ?? []
  if (needle === '') return backends
  return backends.flatMap((backend) => {
    const keys = matchesBackend(backend, needle)
      ? backend.keys
      : backend.keys.filter((key) => keyText(key).includes(needle))
    return keys.length > 0 ? [{ ...backend, keys }] : []
  })
})

const countLabel = computed(() => {
  const backends = inventory.value?.backends.length ?? 0
  const keys =
    inventory.value?.backends.reduce((total, backend) => total + backend.keys.length, 0) ?? 0
  return `${backends} backend${backends === 1 ? '' : 's'} · ${keys} key${keys === 1 ? '' : 's'}`
})

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    inventory.value = await fetchSecrets()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to load the vault inventory'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div data-testid="vault-view" class="space-y-3">
    <div
      v-if="loading && !inventory"
      class="text-gray-500 text-sm animate-pulse"
      data-testid="vault-loading"
    >
      {{ TEXT.loadingVault }}
    </div>

    <div
      v-if="error && !inventory"
      class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
      data-testid="vault-error"
    >
      {{ error }}
      <button class="ml-4 underline hover:opacity-80" data-testid="vault-retry" @click="load">
        Retry
      </button>
    </div>

    <template v-if="inventory">
      <div
        v-if="error"
        class="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-400"
        data-testid="vault-error"
      >
        {{ error }}
        <button class="ml-4 underline hover:opacity-80" data-testid="vault-retry" @click="load">
          Retry
        </button>
      </div>

      <header class="flex flex-wrap items-center gap-2">
        <label class="min-w-40 flex-1">
          <span class="sr-only">Search vault keys</span>
          <input
            v-model="query"
            type="search"
            data-testid="vault-search"
            placeholder="Search backends, keys or config paths…"
            aria-label="Search vault keys"
            class="h-7 w-full rounded border border-gray-300 bg-white px-2 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </label>
        <span data-testid="vault-count" class="shrink-0 text-[11px] text-gray-500">{{
          countLabel
        }}</span>
        <button
          type="button"
          data-testid="vault-refresh"
          class="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-100 disabled:opacity-50"
          :disabled="loading"
          @click="load"
        >
          {{ loading ? 'Refreshing…' : 'Refresh' }}
        </button>
      </header>

      <p
        v-if="inventory.warnings.length > 0"
        data-testid="vault-warnings"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        <span v-for="warning in inventory.warnings" :key="warning" class="block truncate">{{
          warning
        }}</span>
      </p>

      <section
        v-if="inventory.plaintext.length > 0"
        data-testid="vault-plaintext"
        class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
      >
        <p class="font-medium">Plaintext keys are not protected. Store them as secret references.</p>
        <ul class="mt-1 space-y-0.5">
          <li
            v-for="(item, index) in inventory.plaintext"
            :key="`${item.file}:${item.path}`"
            :data-testid="`vault-plaintext-${index}`"
            class="truncate font-mono text-[10px]"
          >
            {{ refLabel(item.file, item.path) }}
          </li>
        </ul>
      </section>

      <div class="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <section
          v-for="backend in filteredBackends"
          :key="backend.prefix"
          :data-testid="`vault-backend-${backendId(backend.prefix)}`"
          class="rounded-lg border border-gray-300 bg-gray-100/70 p-3"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h3 class="font-mono text-sm text-gray-900">{{ backend.prefix }}</h3>
            <span class="shrink-0 text-[10px] text-gray-500">{{
              backend.enabled ? 'enabled' : 'disabled'
            }}</span>
          </div>
          <p class="mt-1 text-xs font-medium text-gray-700">{{ backend.label }}</p>
          <p class="mt-0.5 text-[11px] text-gray-600">{{ backend.description }}</p>
          <dl class="mt-2 space-y-1 text-[11px]">
            <div class="flex gap-2">
              <dt class="w-12 shrink-0 text-gray-500">Status</dt>
              <dd :class="backend.present ? 'text-green-600' : 'text-red-500'">
                {{ backend.present ? 'present' : 'missing' }}
              </dd>
            </div>
            <div class="flex gap-2">
              <dt class="w-12 shrink-0 text-gray-500">Path</dt>
              <dd class="min-w-0 truncate font-mono text-gray-600">{{ backend.location }}</dd>
            </div>
          </dl>

          <p
            v-if="backend.warning"
            :data-testid="`vault-backend-warning-${backendId(backend.prefix)}`"
            class="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-800"
          >
            {{ backend.warning }}
          </p>

          <ul class="mt-2 space-y-1">
            <li
              v-for="key in backend.keys"
              :key="key.name"
              :data-testid="`vault-key-${backendId(backend.prefix)}-${slug(key.name)}`"
              class="rounded border border-gray-300 bg-white px-2 py-1"
            >
              <div class="flex items-baseline justify-between gap-2">
                <code class="min-w-0 truncate font-mono text-[11px] text-gray-800">{{
                  key.name
                }}</code>
                <span
                  :data-testid="`vault-key-presence-${backendId(backend.prefix)}-${slug(key.name)}`"
                  class="shrink-0 text-[10px]"
                  :class="presenceClass(key.present)"
                  >{{ presenceLabel(key.present) }}</span
                >
              </div>
              <ul v-if="key.references.length > 0" class="mt-0.5 space-y-0.5">
                <li
                  v-for="(ref, index) in key.references"
                  :key="`${ref.file}:${ref.path}`"
                  :data-testid="`vault-ref-${backendId(backend.prefix)}-${slug(key.name)}-${index}`"
                  class="truncate font-mono text-[10px] text-gray-500"
                >
                  <a
                    v-if="refHref(ref.file)"
                    :href="refHref(ref.file) ?? undefined"
                    class="text-blue-600 hover:underline"
                    >{{ refLabel(ref.file, ref.path) }}</a
                  >
                  <span v-else>{{ refLabel(ref.file, ref.path) }}</span>
                </li>
              </ul>
              <p v-else class="mt-0.5 text-[10px] text-gray-400">No config reference.</p>
            </li>
            <li
              v-if="backend.keys.length === 0"
              class="text-[11px] text-gray-500"
              :data-testid="`vault-empty-${backendId(backend.prefix)}`"
            >
              0 keys · {{ backend.location }}
            </li>
          </ul>
        </section>
      </div>

      <p v-if="filteredBackends.length === 0" data-testid="vault-no-matches" class="text-xs text-gray-500">
        No matching keys.
      </p>
    </template>
  </div>
</template>
