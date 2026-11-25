<script setup lang="ts">
import { computed } from 'vue'

/**
 * Tiny dependency-free Markdown renderer for run reports.
 *
 * Supports only the subset the run document emits: `#`–`###` headings, unordered lists, fenced
 * code, paragraphs, `**bold**` and inline code. Every value goes through Vue interpolation, so
 * HTML in the source is escaped; the component never uses `v-html`.
 */
const props = defineProps<{ markdown: string }>()

type InlineKind = 'text' | 'strong' | 'code'

interface InlineToken {
  kind: InlineKind
  text: string
}

interface HeadingBlock {
  kind: 'heading'
  level: 1 | 2 | 3
  tokens: InlineToken[]
}

interface ParagraphBlock {
  kind: 'paragraph'
  tokens: InlineToken[]
}

interface ListBlock {
  kind: 'list'
  items: Array<{ depth: number; tokens: InlineToken[] }>
}

interface CodeBlock {
  kind: 'code'
  text: string
}

type Block = HeadingBlock | ParagraphBlock | ListBlock | CodeBlock

// biome-ignore lint/correctness/noUnusedVariables: used in template
const blocks = computed(() => parseMarkdown(props.markdown))

function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index] ?? ''
    if (line.trim() === '') {
      index += 1
      continue
    }

    const fence = /^\s*(`{3,})([^`]*)$/.exec(line)
    if (fence) {
      const marker = fence[1] ?? '```'
      const close = new RegExp(`^\\s*\`{${marker.length},}\\s*$`)
      const code: string[] = []
      index += 1
      while (index < lines.length && !close.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      const level = (heading[1]?.length ?? 1) as 1 | 2 | 3
      blocks.push({ kind: 'heading', level, tokens: parseInline(heading[2] ?? '') })
      index += 1
      continue
    }

    if (/^\s*-\s+/.test(line)) {
      const items: ListBlock['items'] = []
      while (index < lines.length) {
        const item = /^(\s*)-\s+(.*)$/.exec(lines[index] ?? '')
        if (!item) break
        const indent = (item[1] ?? '').replace(/\t/g, '  ').length
        items.push({
          depth: Math.floor(indent / 2),
          tokens: parseInline(item[2] ?? ''),
        })
        index += 1
      }
      blocks.push({ kind: 'list', items })
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length) {
      const current = lines[index] ?? ''
      if (
        current.trim() === '' ||
        /^(#{1,3})\s+/.test(current) ||
        /^\s*-\s+/.test(current) ||
        /^\s*`{3,}/.test(current)
      ) {
        break
      }
      paragraph.push(current)
      index += 1
    }
    blocks.push({ kind: 'paragraph', tokens: parseInline(paragraph.join('\n')) })
  }

  return blocks
}

function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g
  let cursor = 0

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > cursor) tokens.push({ kind: 'text', text: text.slice(cursor, start) })
    const value = match[0]
    if (value.startsWith('**')) {
      tokens.push({ kind: 'strong', text: value.slice(2, -2) })
    } else {
      tokens.push({ kind: 'code', text: value.slice(1, -1) })
    }
    cursor = start + value.length
  }

  if (cursor < text.length) tokens.push({ kind: 'text', text: text.slice(cursor) })
  return tokens
}
</script>

<template>
  <div data-testid="markdown-log" class="text-xs leading-relaxed text-gray-800">
    <template v-for="(block, blockIndex) in blocks" :key="blockIndex">
      <component
        :is="`h${block.level}`"
        v-if="block.kind === 'heading'"
        class="mb-2 mt-3 font-semibold text-gray-900 first:mt-0"
      >
        <template v-for="(token, tokenIndex) in block.tokens" :key="tokenIndex">
          <strong v-if="token.kind === 'strong'" class="font-semibold">{{ token.text }}</strong>
          <code
            v-else-if="token.kind === 'code'"
            class="rounded bg-gray-200 px-1 py-0.5 font-mono text-[11px]"
            >{{ token.text }}</code
          >
          <template v-else>{{ token.text }}</template>
        </template>
      </component>

      <p v-else-if="block.kind === 'paragraph'" class="my-2 whitespace-pre-line">
        <template v-for="(token, tokenIndex) in block.tokens" :key="tokenIndex">
          <strong v-if="token.kind === 'strong'" class="font-semibold text-gray-900">{{
            token.text
          }}</strong>
          <code
            v-else-if="token.kind === 'code'"
            class="rounded bg-gray-200 px-1 py-0.5 font-mono text-[11px]"
            >{{ token.text }}</code
          >
          <template v-else>{{ token.text }}</template>
        </template>
      </p>

      <ul v-else-if="block.kind === 'list'" class="my-1 list-disc pl-5">
        <li
          v-for="(item, itemIndex) in block.items"
          :key="itemIndex"
          :style="{ paddingLeft: `${item.depth * 14}px` }"
        >
          <template v-for="(token, tokenIndex) in item.tokens" :key="tokenIndex">
            <strong v-if="token.kind === 'strong'" class="font-semibold text-gray-900">{{
              token.text
            }}</strong>
            <code
              v-else-if="token.kind === 'code'"
              class="rounded bg-gray-200 px-1 py-0.5 font-mono text-[11px]"
              >{{ token.text }}</code
            >
            <template v-else>{{ token.text }}</template>
          </template>
        </li>
      </ul>

      <pre
        v-else-if="block.kind === 'code'"
        class="my-2 overflow-auto rounded border border-gray-200 bg-white p-2 font-mono text-[11px] leading-snug text-gray-700"
        ><code>{{ block.text }}</code></pre
      >
    </template>
  </div>
</template>
