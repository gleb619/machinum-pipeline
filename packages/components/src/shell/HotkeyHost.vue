<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { type CommandId, commandForEvent } from './keymap'

/**
 * Window-level shortcut listener (layout.md §10.3).
 *
 * Renders nothing. It owns the two global surfaces the shell needs:
 *
 * - `command`: a matched shell chord, with `preventDefault()` applied only then.
 * - Alt-held state: `html.show-hotkeys` makes the `[data-tooltip]` bubbles visible.
 *
 * Listeners are removed on unmount and Alt is released on window blur, so a Cmd-Tab away never
 * leaves the tooltips stuck on screen.
 */
const emit = defineEmits<{
  command: [id: CommandId]
  'alt-change': [held: boolean]
}>()

const altHeld = ref(false)

function setAlt(held: boolean): void {
  if (altHeld.value === held) return
  altHeld.value = held
  document.documentElement.classList.toggle('show-hotkeys', held)
  emit('alt-change', held)
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Alt') setAlt(true)
  const command = commandForEvent(event)
  if (!command) return
  event.preventDefault()
  emit('command', command)
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.key === 'Alt' || !event.altKey) setAlt(false)
}

function onBlur(): void {
  setAlt(false)
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  setAlt(false)
})
</script>

<template>
  <span hidden aria-hidden="true" data-testid="hotkey-host" />
</template>
