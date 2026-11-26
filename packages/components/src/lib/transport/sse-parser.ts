/**
 * Minimal incremental SSE frame parser (T441).
 *
 * Only what the live feed emits is supported: `id:`, `event:`, `data:` and `: comment` heartbeats.
 * Chunks may split a frame anywhere, so parsing resumes from the leftover buffer.
 */

export interface SseFrame {
  id?: string
  event?: string
  data: string
}

export interface SseParser {
  push(chunk: string): SseFrame[]
}

function parseFrame(raw: string): SseFrame | null {
  let id: string | undefined
  let event: string | undefined
  const data: string[] = []

  for (const line of raw.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }

  if (data.length === 0) return null
  return {
    ...(id === undefined ? {} : { id }),
    ...(event === undefined ? {} : { event }),
    data: data.join('\n'),
  }
}

export function createSseParser(): SseParser {
  let buffer = ''
  return {
    push(chunk: string): SseFrame[] {
      buffer = `${buffer}${chunk}`.replace(/\r\n/g, '\n')
      const frames: SseFrame[] = []
      let index = buffer.indexOf('\n\n')
      while (index >= 0) {
        const raw = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const frame = parseFrame(raw)
        if (frame !== null) frames.push(frame)
        index = buffer.indexOf('\n\n')
      }
      return frames
    },
  }
}
