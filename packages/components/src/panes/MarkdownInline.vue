<script setup lang="ts">
import type { InlineToken } from './markdown-blocks'

defineProps<{ tokens: InlineToken[] }>()
</script>

<template>
  <template v-for="(token, tokenIndex) in tokens" :key="tokenIndex">
    <strong v-if="token.kind === 'strong'" class="font-semibold text-gray-900">{{
      token.text
    }}</strong>
    <code
      v-else-if="token.kind === 'code'"
      class="rounded bg-gray-200 px-1 py-0.5 font-mono text-[11px]"
      >{{ token.text }}</code
    >
    <a
      v-else-if="token.kind === 'link'"
      :href="token.href"
      class="text-blue-600 underline decoration-blue-300 hover:text-blue-800"
      >{{ token.text }}</a
    >
    <template v-else>{{ token.text }}</template>
  </template>
</template>
