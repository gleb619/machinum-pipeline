/**
 * Pipeline source fetch (layout.md §10.4, webui.md "Pipeline graph & source").
 *
 * `declared` is a path, so it travels as an encoded query parameter — never as one URL segment.
 * The route answers only for declared pipelines and is never cached, so the editor sees current
 * bytes. This stays under `src/panes/` because `src/lib/api.ts` is owned by another change; once
 * `api.getSource()` lands there, this module can delegate to it.
 */

export interface PipelineSource {
  declared: string
  path: string
  text: string
}

export function sourceUrl(declared: string): string {
  return `/api/pipelines/source?declared=${encodeURIComponent(declared)}`
}

async function responseMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
  } catch {
    // Non-JSON body: fall back to the status line below.
  }
  return `HTTP ${res.status}`
}

/** Raw pipeline source text; every HTTP failure surfaces as an `Error` with the server message. */
export async function fetchSource(declared: string): Promise<PipelineSource> {
  const res = await fetch(sourceUrl(declared))
  if (!res.ok) throw new Error(await responseMessage(res))
  return (await res.json()) as PipelineSource
}
