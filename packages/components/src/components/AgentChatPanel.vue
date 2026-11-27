<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  AgentApiError,
  type AgentEvent,
  type AgentMode,
  type AgentSessionView,
  abortAgentSession,
  agentErrorHint,
  agentEventsUrl,
  createAgentSession,
  listAgentSessions,
  promptAgentSession,
} from '../lib/agent-api'
import { useDrawerSize } from '../lib/drawer-size'
import { ICONS } from '../shell/icons'
import DrawerSizeToggle from './DrawerSizeToggle.vue'

/**
 * Agent chat entry for the navbar (layout.md §10.3).
 *
 * The bell-style trigger opens a **right** drawer: one agent session per panel, prompts sent
 * through `POST /api/agent/sessions/:id/prompt`, and the turn's {@link AgentEvent}s consumed
 * from the session SSE stream. Tool calls render inline as cards; `agent_end` closes the
 * stream. A 403 (`MT_AGENT_WEB=0`) or 503 (no runtime) becomes a hint instead of a dead
 * drawer — the same states documented in webui.md §Agent API.
 *
 * The composer stacks an input on top of one row: the mode picker (`assist` / `book`) on the
 * left and the send button on the right. `agent-chat-history` (left of the close button) swaps
 * the message list for the live session list from `GET /api/agent/sessions`.
 */

interface ToolCard {
  id: string
  name: string
  args: unknown
  ok?: boolean
  output?: string
}

interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  text: string
  tools: ToolCard[]
  error?: string
}

const open = ref(false)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('agent-chat')
const session = ref<AgentSessionView | null>(null)
const messages = ref<ChatMessage[]>([])
const input = ref('')
const mode = ref<AgentMode>('assist')
const busy = ref(false)
const hint = ref<string | null>(null)
const error = ref<string | null>(null)
const scroller = ref<HTMLElement | null>(null)

// History view (alternate contents of `agent-chat-messages`).
const showHistory = ref(false)
const historySessions = ref<AgentSessionView[]>([])
const historyLoading = ref(false)
const historyError = ref<string | null>(null)

let source: EventSource | null = null
let lastEventId = 0
let nextMessageId = 1

// biome-ignore lint/correctness/noUnusedVariables: used in template
const canSend = computed(() => input.value.trim().length > 0 && !busy.value && hint.value === null)
// biome-ignore lint/correctness/noUnusedVariables: used in template
const canType = computed(() => hint.value === null)

function pushMessage(role: ChatMessage['role']): ChatMessage {
  const entry: ChatMessage = { id: nextMessageId++, role, text: '', tools: [] }
  messages.value.push(entry)
  return entry
}

/** Streamed deltas belong to the assistant message that is being written right now. */
function activeAssistant(): ChatMessage {
  const last = messages.value[messages.value.length - 1]
  if (last?.role === 'assistant') return last
  return pushMessage('assistant')
}

function findTool(id: string): ToolCard | undefined {
  for (let index = messages.value.length - 1; index >= 0; index -= 1) {
    const found = messages.value[index]?.tools.find((tool) => tool.id === id)
    if (found) return found
  }
  return undefined
}

function failWith(cause: unknown): void {
  const status = cause instanceof AgentApiError ? cause.status : 0
  const hintText = status === 0 ? null : agentErrorHint(status)
  hint.value = hintText
  error.value = hintText === null ? (cause instanceof Error ? cause.message : 'Agent failed') : null
}

async function scrollToEnd(): Promise<void> {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function applyEvent(event: AgentEvent): void {
  switch (event.type) {
    case 'agent_start':
      busy.value = true
      break
    case 'text_delta':
      activeAssistant().text += event.text
      void scrollToEnd()
      break
    case 'tool_start':
      activeAssistant().tools.push({
        id: event.id,
        name: event.name,
        args: event.args,
      })
      void scrollToEnd()
      break
    case 'tool_end': {
      const tool = findTool(event.id)
      if (tool) {
        tool.ok = event.ok
        tool.output = event.output
      }
      break
    }
    case 'agent_end':
      busy.value = false
      if (event.error !== undefined && event.error !== 'aborted') {
        error.value = event.error
        activeAssistant().error = event.error
      }
      closeStream()
      break
  }
}

function closeStream(): void {
  source?.close()
  source = null
}

function ensureStream(): void {
  const id = session.value?.id
  if (!id || source !== null) return

  const stream = new EventSource(agentEventsUrl(id, lastEventId))
  source = stream
  const onEvent = (raw: Event): void => {
    const event = raw as MessageEvent<string>
    const sequence = Number(event.lastEventId)
    if (Number.isSafeInteger(sequence) && sequence > lastEventId) lastEventId = sequence
    try {
      applyEvent(JSON.parse(event.data) as AgentEvent)
    } catch {
      // A malformed frame must not kill the stream.
    }
  }
  for (const type of ['agent_start', 'text_delta', 'tool_start', 'tool_end', 'agent_end']) {
    stream.addEventListener(type, onEvent)
  }
  stream.addEventListener('end', closeStream)
}

async function ensureSession(): Promise<string | null> {
  if (session.value) return session.value.id
  try {
    session.value = await createAgentSession({ mode: mode.value })
    hint.value = null
    error.value = null
    return session.value.id
  } catch (cause) {
    failWith(cause)
    return null
  }
}

async function openDrawer(): Promise<void> {
  open.value = true
  error.value = null
  const id = await ensureSession()
  if (id === null) return
  busy.value = session.value?.status === 'running'
  ensureStream()
  void scrollToEnd()
}

function closeDrawer(): void {
  open.value = false
  showHistory.value = false
  closeStream()
}

/** Drop the current session and lazily start one in the newly picked mode. */
async function switchMode(next: AgentMode): Promise<void> {
  if (next === mode.value) return
  mode.value = next
  closeStream()
  lastEventId = 0
  session.value = null
  messages.value = []
  error.value = null
  hint.value = null
  busy.value = false
  if (!open.value) return
  const id = await ensureSession()
  if (id === null) return
  // A freshly created session is always idle.
  busy.value = false
  ensureStream()
  void scrollToEnd()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function onModeChange(event: Event): void {
  const next = (event.target as HTMLSelectElement).value
  if (next !== 'assist' && next !== 'book') return
  // `busy` blocks the select in the UI; the guard keeps a stray event harmless.
  if (busy.value) return
  void switchMode(next)
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toggle(): void {
  if (open.value) closeDrawer()
  else void openDrawer()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function send(): Promise<void> {
  const text = input.value.trim()
  if (text === '' || busy.value || hint.value !== null) return

  const id = await ensureSession()
  if (id === null) return

  pushMessage('user').text = text
  input.value = ''
  error.value = null
  busy.value = true
  ensureStream()
  try {
    session.value = await promptAgentSession(id, text)
  } catch (cause) {
    busy.value = false
    failWith(cause)
    // A disposed session cannot be prompted again; the next send creates a fresh one.
    if (cause instanceof AgentApiError && cause.status === 404) session.value = null
  }
  void scrollToEnd()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
async function stop(): Promise<void> {
  const id = session.value?.id
  if (!id) return
  try {
    session.value = await abortAgentSession(id)
  } catch (cause) {
    failWith(cause)
  }
  busy.value = false
}

/** Toggle the history list; the drawer keeps the composer hidden while it is open. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
async function toggleHistory(): Promise<void> {
  if (showHistory.value) {
    showHistory.value = false
    return
  }
  showHistory.value = true
  historyError.value = null
  historyLoading.value = true
  try {
    historySessions.value = await listAgentSessions()
  } catch (cause) {
    historyError.value = cause instanceof Error ? cause.message : 'Could not load sessions'
  } finally {
    historyLoading.value = false
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function backToChat(): void {
  showHistory.value = false
}

/** Reattach to an existing session; the SSE buffer replays its transcript from id 0. */
// biome-ignore lint/correctness/noUnusedVariables: used in template
function selectSession(view: AgentSessionView): void {
  closeStream()
  lastEventId = 0
  nextMessageId = 1
  session.value = view
  mode.value = view.mode
  messages.value = []
  hint.value = null
  error.value = null
  busy.value = view.status === 'running'
  showHistory.value = false
  ensureStream()
  void scrollToEnd()
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function toolState(tool: ToolCard): string {
  if (tool.ok === undefined) return 'running'
  return tool.ok ? 'ok' : 'failed'
}

// biome-ignore lint/correctness/noUnusedVariables: used in template
function sessionStamp(view: AgentSessionView): string {
  return new Date(view.updatedAt).toLocaleString()
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) closeDrawer()
}

onMounted(() => document.addEventListener('keydown', onDocumentKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onDocumentKeydown)
  closeStream()
})
</script>

<template>
  <div>
    <button
      type="button"
      data-testid="agent-chat-button"
      aria-haspopup="dialog"
      :aria-expanded="open"
      aria-label="Agent chat"
      title="Agent chat"
      class="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-300 bg-gray-100 text-gray-600 transition-opacity hover:opacity-80"
      @click="toggle"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-4 w-4"
      >
        <path v-for="d in ICONS.chat" :key="d" :d="d" />
      </svg>
    </button>

    <div v-if="open">
      <div
        data-testid="agent-chat-backdrop"
        class="fixed inset-0 z-30 bg-gray-900/20"
        aria-hidden="true"
        @click="closeDrawer"
      />

      <aside
        data-testid="agent-chat-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Agent chat"
        class="fixed inset-y-0 right-0 z-40 flex flex-col border-l border-gray-300 bg-gray-50 shadow-xl"
        :class="widthClass"
      >
        <header class="flex h-10 shrink-0 items-center justify-between border-b border-gray-300 px-3">
          <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">Agent</span>
          <div class="flex items-center gap-1">
            <DrawerSizeToggle :size="size" @update:size="setSize" />
            <button
              type="button"
              data-testid="agent-chat-history"
              :aria-pressed="showHistory"
              aria-label="Session history"
              title="Session history"
              class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              @click="toggleHistory"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-4 w-4"
              >
                <path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h7" />
              </svg>
            </button>
            <button
              type="button"
              data-testid="agent-chat-close"
              aria-label="Close agent chat"
              title="Close (Esc)"
              class="flex h-7 w-7 items-center justify-center rounded text-gray-500 hover:bg-gray-200 hover:text-gray-900"
              @click="closeDrawer"
            >
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
        </header>

        <div
          ref="scroller"
          data-testid="agent-chat-messages"
          class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3"
          :aria-busy="busy"
        >
          <div v-if="showHistory" data-testid="agent-chat-history-view" class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                Sessions
              </span>
              <button
                type="button"
                data-testid="agent-chat-back"
                class="rounded border border-gray-300 bg-white px-2 py-0.5 text-[11px] text-gray-700 hover:border-gray-400"
                @click="backToChat"
              >
                Back to chat
              </button>
            </div>

            <p
              v-if="historyLoading"
              data-testid="agent-chat-history-loading"
              class="py-3 text-center text-xs text-gray-500"
            >
              Loading sessions…
            </p>
            <p
              v-else-if="historyError"
              data-testid="agent-chat-history-error"
              class="rounded border border-red-300 bg-red-50 px-2 py-2 text-[11px] text-red-600"
            >
              {{ historyError }}
            </p>
            <p
              v-else-if="historySessions.length === 0"
              data-testid="agent-chat-history-empty"
              class="py-3 text-center text-xs text-gray-500"
            >
              No sessions yet.
            </p>
            <ul v-else class="space-y-1">
              <li v-for="item in historySessions" :key="item.id">
                <button
                  type="button"
                  data-testid="agent-chat-history-item"
                  :data-session-id="item.id"
                  :data-mode="item.mode"
                  class="w-full rounded-md border px-2 py-1.5 text-left text-xs hover:border-gray-400"
                  :class="
                    session?.id === item.id
                      ? 'border-blue-300 bg-blue-50 text-gray-800'
                      : 'border-gray-200 bg-white text-gray-700'
                  "
                  @click="selectSession(item)"
                >
                  <span class="flex items-center justify-between gap-2">
                    <span class="truncate font-mono text-[11px]">{{ item.id }}</span>
                    <span class="shrink-0 text-[10px] uppercase text-gray-500">{{ item.mode }}</span>
                  </span>
                  <span class="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-gray-400">
                    <span>{{ item.status }}</span>
                    <span>{{ sessionStamp(item) }}</span>
                  </span>
                </button>
              </li>
            </ul>
          </div>

          <template v-else>
            <p
              v-if="hint"
              data-testid="agent-chat-hint"
              class="rounded border border-amber-300 bg-amber-50 px-2 py-2 text-[11px] text-amber-800"
            >
              {{ hint }}
            </p>
            <p
              v-else-if="error"
              data-testid="agent-chat-error"
              class="rounded border border-red-300 bg-red-50 px-2 py-2 text-[11px] text-red-600"
            >
              {{ error }}
            </p>

            <p
              v-if="messages.length === 0 && !hint && !error"
              data-testid="agent-chat-empty"
              class="py-4 text-center text-xs text-gray-500"
            >
              Ask the agent about this project.
            </p>

            <div
              v-for="entry in messages"
              :key="entry.id"
              :data-testid="`agent-message-${entry.role}`"
              class="rounded-md border px-2 py-1.5 text-xs"
              :class="
                entry.role === 'user'
                  ? 'border-blue-200 bg-blue-50 text-gray-800'
                  : 'border-gray-200 bg-white text-gray-800'
              "
            >
              <p v-if="entry.text" class="whitespace-pre-wrap break-words">{{ entry.text }}</p>
              <p v-else-if="entry.role === 'assistant'" class="text-gray-400">…</p>

              <ul v-if="entry.tools.length > 0" class="mt-1 space-y-1">
                <li
                  v-for="tool in entry.tools"
                  :key="tool.id"
                  data-testid="agent-tool-card"
                  class="rounded border border-gray-200 bg-gray-50 px-2 py-1"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate font-mono text-[11px] text-gray-700">{{ tool.name }}</span>
                    <span
                      class="shrink-0 text-[10px] uppercase"
                      :class="tool.ok === false ? 'text-red-500' : 'text-gray-400'"
                      >{{ toolState(tool) }}</span
                    >
                  </div>
                  <pre class="mt-0.5 overflow-x-auto whitespace-pre-wrap break-words text-[10px] text-gray-500">{{ formatJson(tool.args) }}</pre>
                  <pre
                    v-if="tool.output"
                    data-testid="agent-tool-output"
                    class="mt-0.5 overflow-x-auto whitespace-pre-wrap break-words text-[10px] text-gray-600"
                    >{{ tool.output }}</pre
                  >
                </li>
              </ul>

              <p
                v-if="entry.error"
                data-testid="agent-message-error"
                class="mt-1 break-words text-[11px] text-red-600"
              >
                {{ entry.error }}
              </p>
            </div>
          </template>
        </div>

        <form v-if="!showHistory" class="shrink-0 border-t border-gray-300 px-3 py-2" @submit.prevent="send">
          <textarea
            v-model="input"
            data-testid="agent-chat-input"
            :disabled="!canType"
            rows="2"
            placeholder="Ask the agent…"
            aria-label="Agent prompt"
            class="w-full resize-none rounded-md border border-gray-300 px-2 py-1 text-xs text-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
            @keydown.enter.exact.prevent="send"
          />
          <div class="mt-1 flex items-center justify-between gap-2">
            <select
              data-testid="agent-chat-mode"
              :value="mode"
              :disabled="busy || !canType"
              aria-label="Agent mode"
              title="Agent mode"
              class="rounded-md border border-gray-300 bg-white px-1.5 py-1 text-xs text-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
              @change="onModeChange"
            >
              <option value="assist">Assist</option>
              <option value="book">Book</option>
            </select>
            <div class="flex items-center gap-2">
              <button
                v-if="busy"
                type="button"
                data-testid="agent-chat-abort"
                class="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-400"
                @click="stop"
              >
                Stop
              </button>
              <button
                type="submit"
                data-testid="agent-chat-send"
                :disabled="!canSend"
                aria-label="Send"
                title="Send (Enter)"
                class="flex h-7 w-7 items-center justify-center rounded-md bg-green-500 text-gray-50 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  class="h-4 w-4"
                >
                  <path d="M1.5 13.5 14.5 8 1.5 2.5v4L11 8l-9.5 1.5z" />
                </svg>
              </button>
            </div>
          </div>
        </form>
      </aside>
    </div>
  </div>
</template>
