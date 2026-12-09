import type { ToolContext } from '@mt/core'
import type { DoctorProbe, DoctorStage } from './types.js'

type ToolsModule = typeof import('@mt/tools')
type ResolveParts = NonNullable<Parameters<ToolsModule['resolveLlmConfigFromCtx']>[1]>
type LlmLayer = NonNullable<ResolveParts['input']>

/** Tool → provider. `mock` has no provider and is never probed. */
// constants-allow: typed with a module-local type and single-use
const PROVIDER_BY_TOOL: Readonly<Record<string, LlmLayer['provider']>> = {
  router: 'router',
  'openrouter-free': 'openrouter',
  'openrouter-pool': 'openrouter',
  ollama: 'ollama',
}

export interface ProbeRun {
  /** Probe per stage name. */
  stage: Map<string, DoctorProbe>
  /** Probe per `<stage>|<candidate id>`. */
  candidate: Map<string, DoctorProbe>
  /** True when the mock backend made every stage probe a no-op. */
  skippedMock: boolean
}

/** Layer for one stage probe; undefined for the offline mock backend. */
export function stageProbeLayer(tool: string, model: string, use?: string): LlmLayer | undefined {
  const provider = PROVIDER_BY_TOOL[tool]
  if (!provider) return undefined
  return { provider, model, ...(use ? { use } : {}) }
}

function toDoctorProbe(result: {
  ok: boolean
  status: number
  latencyMs: number
  contentChars: number
  reasoningChars: number
  reason?: string
}): DoctorProbe {
  return {
    ok: result.ok,
    status: result.status,
    latencyMs: result.latencyMs,
    contentChars: result.contentChars,
    reasoningChars: result.reasoningChars,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
  }
}

function cacheKey(parts: Array<string | undefined>): string {
  return parts.map((part) => part ?? '').join('|')
}

/**
 * Probe every distinct backend/model once. Stage models and scored candidates share the cache,
 * so two stages on the same model make one request.
 */
export async function runProbes(
  tools: ToolsModule,
  ctx: ToolContext,
  stages: readonly DoctorStage[],
): Promise<ProbeRun> {
  const stage = new Map<string, DoctorProbe>()
  const candidate = new Map<string, DoctorProbe>()
  const stageCache = new Map<string, Promise<DoctorProbe>>()
  const candidateCache = new Map<string, Promise<DoctorProbe>>()
  let skippedMock = false

  for (const entry of stages) {
    const layer = stageProbeLayer(entry.backend, entry.model, entry.use)
    if (!layer) {
      if (entry.backend === 'mock') skippedMock = true
    } else {
      const key = cacheKey([layer.provider, layer.model, layer.use])
      let probe = stageCache.get(key)
      if (!probe) {
        probe = tools.probeLlmConfig(ctx, layer).then(toDoctorProbe)
        stageCache.set(key, probe)
      }
      stage.set(entry.name, await probe)
    }

    for (const spec of entry.candidates) {
      const key = cacheKey([spec.provider, spec.model, spec.baseUrl, spec.use])
      let probe = candidateCache.get(key)
      if (!probe) {
        probe = tools.probeCandidate(ctx, spec).then((result) => toDoctorProbe(result.result))
        candidateCache.set(key, probe)
      }
      candidate.set(`${entry.name}|${spec.id}`, await probe)
    }
  }

  return { stage, candidate, skippedMock }
}
