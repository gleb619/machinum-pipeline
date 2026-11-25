import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { pathExists, readMtConfig } from '@mt/core'
import { defineEventHandler } from 'h3'
import { serveRootOf } from '../../utils/sync-root.js'

/**
 * `GET /api/projects` — sibling projects the admin UI can switch to.
 *
 * A project is a directory directly under the parent of the served root that contains an
 * `mt.json`. The current project is always present, even when the parent cannot be read.
 * A malformed sibling config is tolerated: the directory name stands in for its name.
 */
export interface ProjectOption {
  id: string
  name: string
  root: string
  current?: boolean
}

export interface ProjectsResponse {
  current: ProjectOption | null
  projects: ProjectOption[]
}

export default defineEventHandler(async (event): Promise<ProjectsResponse> => {
  const root = resolve(serveRootOf(event))
  const currentId = basename(root)
  const current: ProjectOption = {
    id: currentId,
    name: await projectNameOf(root, currentId),
    root,
    current: true,
  }

  const found = new Map<string, ProjectOption>()
  let entries: Dirent[] = []
  try {
    entries = await readdir(dirname(root), { withFileTypes: true })
  } catch {
    // Unreadable parent: fall through with the current project only.
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const id = entry.name
    const projectRoot = join(dirname(root), id)
    if (!(await pathExists(join(projectRoot, 'mt.json')))) continue
    found.set(id, {
      id,
      name: await projectNameOf(projectRoot, id),
      root: projectRoot,
      ...(projectRoot === current.root ? { current: true } : {}),
    })
  }
  found.set(current.id, current)

  return {
    current,
    projects: [...found.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    ),
  }
})

async function projectNameOf(root: string, fallback: string): Promise<string> {
  try {
    const config = await readMtConfig(root)
    const name = config.project?.name
    return typeof name === 'string' && name !== '' ? name : fallback
  } catch {
    return fallback
  }
}
