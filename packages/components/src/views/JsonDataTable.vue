<script setup lang="ts">
import { computed, ref } from 'vue'
import type { JsonTableData } from '../lib/file-view'

type SortDirection = 'asc' | 'desc'

const props = defineProps<{ data: JsonTableData }>()

const sortColumn = ref<string | null>(null)
const sortDirection = ref<SortDirection>('asc')

function preview(value: unknown): string {
  if (Array.isArray(value)) return `[${value.length}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).length}}`
  if (value === null) return 'null'
  if (value === undefined) return ''
  return String(value)
}

function sortValue(value: unknown): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  return preview(value).toLocaleLowerCase()
}

function compare(left: unknown, right: unknown): number {
  const a = sortValue(left)
  const b = sortValue(right)
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b))
}

function toggleSort(column: string): void {
  if (sortColumn.value === column) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
    return
  }
  sortColumn.value = column
  sortDirection.value = 'asc'
}

const rows = computed(() => {
  const column = sortColumn.value
  if (column === null) return props.data.rows
  const direction = sortDirection.value === 'asc' ? 1 : -1
  return [...props.data.rows].sort(
    (left, right) => compare(left[column], right[column]) * direction,
  )
})

function ariaSort(column: string): 'ascending' | 'descending' | 'none' {
  if (sortColumn.value !== column) return 'none'
  return sortDirection.value === 'asc' ? 'ascending' : 'descending'
}
</script>

<template>
  <div class="h-full overflow-auto">
    <table
      data-testid="file-json-table"
      class="min-w-full border-collapse text-left text-[11px]"
    >
      <thead class="sticky top-0 bg-gray-100 text-gray-600">
        <tr>
          <th
            v-for="column in data.columns"
            :key="column"
            scope="col"
            :aria-sort="ariaSort(column)"
            class="border-b border-gray-300 px-2 py-1 font-semibold"
          >
            <button
              type="button"
              :data-testid="`file-table-sort-${column}`"
              class="flex w-full items-center gap-1 text-left hover:text-gray-900"
              @click="toggleSort(column)"
            >
              <span>{{ column }}</span>
              <span v-if="sortColumn === column" class="text-[9px] text-gray-400">
                {{ sortDirection === 'asc' ? '▲' : '▼' }}
              </span>
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="index"
          data-testid="file-table-row"
          class="border-b border-gray-200 align-top odd:bg-white even:bg-gray-50"
        >
          <td
            v-for="column in data.columns"
            :key="column"
            class="max-w-[28rem] break-words px-2 py-1 text-gray-700"
          >
            {{ preview(row[column]) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
