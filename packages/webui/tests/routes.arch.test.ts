import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

async function fileExists(relativePath: string): Promise<boolean> {
  try {
    await access(join(__dirname, relativePath))
    return true
  } catch {
    return false
  }
}

describe('UC-27 - Admin API Routes & Config (architectural)', () => {
  it('nitro.config.ts exists', async () => {
    expect(await fileExists('../nitro.config.ts')).toBe(true)
  })

  it('vitest.config.ts exists', async () => {
    expect(await fileExists('../vitest.config.ts')).toBe(true)
  })

  it('health route exists', async () => {
    expect(await fileExists('../server/routes/api/health.ts')).toBe(true)
  })

  it('runs index route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/index.ts')).toBe(true)
  })

  it('run detail route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/[id].ts')).toBe(true)
  })

  it('run events SSE route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/[id]/events.ts')).toBe(true)
  })

  it('mounts the built-in router middleware and runtime plugin', async () => {
    expect(await fileExists('../server/middleware/router-api.ts')).toBe(true)
    expect(await fileExists('../server/plugins/router-runtime.ts')).toBe(true)
  })

  it('pipelines route exists', async () => {
    expect(await fileExists('../server/routes/api/pipelines.ts')).toBe(true)
  })

  it('project selector, inspect and install routes exist', async () => {
    expect(await fileExists('../server/routes/api/projects.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/install.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/runs/[id]/inspect.ts')).toBe(true)
  })

  it('cross-process ingest register route exists', async () => {
    expect(await fileExists('../server/routes/api/ingest/register.ts')).toBe(true)
  })

  it('tool registry and standalone tool run routes exist', async () => {
    expect(await fileExists('../server/routes/api/tools/index.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/tools/run.ts')).toBe(true)
  })

  it('filter registry route and its catalogue exist', async () => {
    expect(await fileExists('../server/routes/api/filters/index.ts')).toBe(true)
    expect(await fileExists('../server/utils/filter-catalogue.ts')).toBe(true)
  })

  it('annotation registry route, loader and manifest exist', async () => {
    expect(await fileExists('../server/routes/api/annotations.ts')).toBe(true)
    expect(await fileExists('../server/utils/annotation-registry.ts')).toBe(true)
    expect(await fileExists('../server/utils/annotation-manifest.json')).toBe(true)
  })

  it('skill route and its catalogue exist', async () => {
    expect(await fileExists('../server/routes/api/skill.ts')).toBe(true)
    expect(await fileExists('../server/utils/skill-catalogue.ts')).toBe(true)
  })

  it('MCP surface route and its catalogue exist', async () => {
    expect(await fileExists('../server/routes/api/mcp.ts')).toBe(true)
    expect(await fileExists('../server/utils/mcp-catalogue.ts')).toBe(true)
  })

  it('runs start route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/start.ts')).toBe(true)
  })

  it('run pause route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/[id]/pause.ts')).toBe(true)
  })

  it('run resume route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/[id]/resume.ts')).toBe(true)
  })

  it('run stop route exists', async () => {
    expect(await fileExists('../server/routes/api/runs/[id]/stop.ts')).toBe(true)
  })

  it('worker registry and signal routes exist', async () => {
    expect(await fileExists('../server/routes/api/workers/index.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/workers/[id]/signals.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/workers/[id]/heartbeat.ts')).toBe(true)
    expect(await fileExists('../server/utils/worker-registry.ts')).toBe(true)
  })

  it('sync manifest and files routes exist', async () => {
    expect(await fileExists('../server/routes/api/sync/manifest.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/sync/files.ts')).toBe(true)
  })

  it('live feed routes and their bus exist', async () => {
    expect(await fileExists('../server/routes/api/live/events.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/live/poll.ts')).toBe(true)
    expect(await fileExists('../server/utils/live-events.ts')).toBe(true)
    expect(await fileExists('../server/utils/live-runs.ts')).toBe(true)
  })

  it('agent session routes exist', async () => {
    expect(await fileExists('../server/routes/api/agent/sessions/index.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/agent/sessions/[id]/prompt.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/agent/sessions/[id]/events.ts')).toBe(true)
    expect(await fileExists('../server/routes/api/agent/sessions/[id]/abort.ts')).toBe(true)
  })
})
