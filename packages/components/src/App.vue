<script setup lang="ts">
import { ref } from 'vue'
import ToastRow from './components/ToastRow.vue'
import PipelinesView from './views/PipelinesView.vue'
import RouterView from './views/RouterView.vue'
import RunsView from './views/RunsView.vue'
import WorkersView from './views/WorkersView.vue'
import { VIEW_TITLES, type ViewName } from './workspace/routes'

/** Screens in the shipped header-tab bar (layout.md §2 order); Settings lives in the Studio shell. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
const tabs: ViewName[] = ['pipelines', 'runs', 'router', 'workers']

// biome-ignore lint/correctness/noUnusedVariables: used in template
const activeTab = ref<ViewName>('pipelines')
// biome-ignore lint/correctness/noUnusedVariables: used in template
const toast = ref<string | null>(null)
</script>

<template>
  <div class="min-h-screen bg-gray-50 text-gray-900">
    <div class="max-w-4xl mx-auto px-4 py-8">
      <header class="mb-8">
        <div class="flex items-center justify-between">
          <h1 class="text-2xl font-bold tracking-tight text-gray-900">Mt — Pipeline Admin</h1>
          <nav class="flex gap-4 text-sm">
            <button
              v-for="tab in tabs"
              :key="tab"
              class="transition-colors"
              :class="activeTab === tab ? 'text-gray-950 font-medium' : 'text-blue-400 hover:opacity-80'"
              @click="activeTab = tab"
            >
              {{ VIEW_TITLES[tab] }}
            </button>
          </nav>
        </div>
      </header>

      <ToastRow :message="toast" @dismiss="toast = null" />

      <PipelinesView
        v-if="activeTab === 'pipelines'"
        @toast="toast = $event"
      />
      <RunsView
        v-else-if="activeTab === 'runs'"
        @toast="toast = $event"
        @open-pipelines="activeTab = 'pipelines'"
      />
      <RouterView v-else-if="activeTab === 'router'" />
      <WorkersView v-else-if="activeTab === 'workers'" />
    </div>
  </div>
</template>
