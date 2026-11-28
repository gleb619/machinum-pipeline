import {
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
  listOllamaModels,
  ollamaApiRoot,
  ollamaHealth,
} from '../../src/core/ollama-tool.js'

/**
 * GPU test warmup. borispc3 unloads the model between requests (VRAM), so a cold chat takes
 * ~80 s and blows the old 30 s IT timeout. Loading the model once via the native `/api/chat`
 * with `keep_alive` pins it in VRAM for the whole test run, so every test's chat is a fast
 * warm request. Also fails loudly (never skips) when the server is unreachable.
 */

/** How long the warmup asks ollama to keep the model loaded (covers a full test run). */
export const GPU_WARMUP_KEEP_ALIVE = '30m'

/** Generous ceiling for the warmup itself (a cold model load can take minutes). */
export const GPU_WARMUP_TIMEOUT_MS = 300_000

const gateHint =
  'The ollama server (set MT_OLLAMA_URL to the GPU server) must be up to run `pnpm test:gpu`. ' +
  'Report this failure — do not skip the GPU gate and do not merge without it.'

/** Same endpoint the tests resolve. */
export function gpuBaseUrl(): string {
  return process.env.MT_OLLAMA_URL ?? OLLAMA_BASE_URL
}

/** Model the tests will use: MT_OLLAMA_MODEL, else the project default if present, else first chat model. */
export async function resolveGpuModel(baseUrl: string): Promise<string> {
  const names = (await listOllamaModels(baseUrl)).map((m) => m.name)
  return (
    process.env.MT_OLLAMA_MODEL ??
    (names.includes(OLLAMA_MODEL) ? OLLAMA_MODEL : names.find((n) => !/embed|bge|ocr/i.test(n))) ??
    ''
  )
}

/**
 * Health-check the GPU server, resolve the chat model, and load it into VRAM with
 * `keep_alive`. Throws with the gate hint when the server is unreachable or has no
 * chat model — the caller (vitest globalSetup) turns that into a failed run.
 */
export async function warmupGpuServer(): Promise<{ baseUrl: string; model: string }> {
  const baseUrl = gpuBaseUrl()
  const health = await ollamaHealth(baseUrl)
  if (!health.ok) {
    throw new Error(
      `GPU server unreachable at ${health.baseUrl} (default ${OLLAMA_BASE_URL}): ${health.error}. ${gateHint}`,
    )
  }
  const model = await resolveGpuModel(health.baseUrl)
  if (!model)
    throw new Error(`No chat model on ${health.baseUrl}; set MT_OLLAMA_MODEL. ${gateHint}`)

  const res = await fetch(`${ollamaApiRoot(health.baseUrl)}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'Reply with exactly: GPU OK' }],
      stream: false,
      keep_alive: GPU_WARMUP_KEEP_ALIVE,
    }),
    signal: AbortSignal.timeout(GPU_WARMUP_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(
      `GPU warmup chat failed on ${health.baseUrl} (model ${model}): ${res.status} ${await res.text()}. ${gateHint}`,
    )
  }
  return { baseUrl: health.baseUrl, model }
}
