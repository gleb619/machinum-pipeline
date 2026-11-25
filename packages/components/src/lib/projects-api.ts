/**
 * `GET /api/projects` — sibling projects the workspace can switch to.
 *
 * The server discovers directories with `mt.json` next to the serve root. One project (the
 * current one) means the selector stays hidden; a missing endpoint is not an error either.
 */

export const PROJECT_HEADER = 'x-mt-project'

export interface ProjectOption {
  id: string
  name: string
  root: string
  current?: boolean
}

export interface ProjectsDocument {
  current: ProjectOption | null
  projects: ProjectOption[]
}

export async function fetchProjects(): Promise<ProjectsDocument | null> {
  try {
    const res = await fetch('/api/projects')
    if (!res.ok) return null
    const body = (await res.json()) as Partial<ProjectsDocument>
    if (!Array.isArray(body.projects)) return null
    const projects = body.projects.filter(
      (entry): entry is ProjectOption =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.id === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.root === 'string',
    )
    const current =
      body.current && typeof body.current === 'object' && typeof body.current.id === 'string'
        ? (body.current as ProjectOption)
        : (projects.find((entry) => entry.current) ?? null)
    return { current, projects }
  } catch {
    return null
  }
}
