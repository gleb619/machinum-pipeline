import { warmupGpuServer } from './gpu-warmup.js'

/** Vitest globalSetup: preload the GPU model into VRAM before any test starts. */
export default async function setup(): Promise<void> {
  const { baseUrl, model } = await warmupGpuServer()
  console.log(`[gpu] model ${model} warmed up on ${baseUrl} (keep_alive ${'30m'})`)
}
