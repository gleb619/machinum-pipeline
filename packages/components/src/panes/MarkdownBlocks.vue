<script setup lang="ts">
import MarkdownInline from './MarkdownInline.vue'
import type { Block } from './markdown-blocks'

defineProps<{ blocks: Block[] }>()
</script>

<template>
  <template v-for="(block, blockIndex) in blocks" :key="blockIndex">
    <component
      :is="`h${block.level}`"
      v-if="block.kind === 'heading'"
      class="mb-2 mt-3 font-semibold text-gray-900 first:mt-0"
    >
      <MarkdownInline :tokens="block.tokens" />
    </component>

    <p v-else-if="block.kind === 'paragraph'" class="my-2 whitespace-pre-line">
      <MarkdownInline :tokens="block.tokens" />
    </p>

    <ul v-else-if="block.kind === 'list'" class="my-1 list-disc pl-5">
      <li
        v-for="(item, itemIndex) in block.items"
        :key="itemIndex"
        :style="{ paddingLeft: `${item.depth * 14}px` }"
      >
        <MarkdownInline :tokens="item.tokens" />
      </li>
    </ul>

    <pre
      v-else-if="block.kind === 'code'"
      class="my-2 overflow-auto rounded border border-gray-200 bg-white p-2 font-mono text-[11px] leading-snug text-gray-700"
      ><code>{{ block.text }}</code></pre
    >

    <table
      v-else-if="block.kind === 'table'"
      data-testid="markdown-table"
      class="my-2 w-full border-collapse text-left text-[11px]"
    >
      <thead>
        <tr>
          <th
            v-for="(cell, cellIndex) in block.headers"
            :key="cellIndex"
            class="border border-gray-300 bg-gray-100 px-2 py-1 font-semibold text-gray-900"
          >
            <MarkdownInline :tokens="cell" />
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, rowIndex) in block.rows" :key="rowIndex">
          <td
            v-for="(cell, cellIndex) in row"
            :key="cellIndex"
            class="border border-gray-300 px-2 py-1 align-top"
          >
            <MarkdownInline :tokens="cell" />
          </td>
        </tr>
      </tbody>
    </table>

    <blockquote
      v-else-if="block.kind === 'blockquote'"
      class="my-2 border-l-4 border-gray-300 pl-3 text-gray-600"
    >
      <MarkdownBlocks :blocks="block.blocks" />
    </blockquote>

    <hr v-else-if="block.kind === 'rule'" class="my-3 border-gray-300" />
  </template>
</template>
