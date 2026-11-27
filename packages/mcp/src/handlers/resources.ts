import { readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { BookReadResult, ChapterReadResult, DiscoveredPipeline } from '@mt/core'
import { Store, discoverPipelines, readBookContent, readChapterContent } from '@mt/core'
import { listRuns } from './runs.js'
import type { ResourceItem, ResourceReadResult } from './types.js'
import {
  assertSafeRunId,
  readRequiredString,
  resolveInsideRoot,
  resolveProjectRoot,
} from './util.js'

export async function handleResourcesList(
  projectRoot: string,
): Promise<{ resources: ResourceItem[] }> {
  const root = resolveProjectRoot(projectRoot)
  const pipelines = await discoverPipelines(root)
  const resources: ResourceItem[] = pipelines.map((pipeline: DiscoveredPipeline) => ({
    uri: `mt://pipeline/${encodeURI(toUriPath(relative(root, pipeline.path)))}`,
    name: pipeline.declared,
    description: 'Pipeline source module',
    mimeType: 'text/plain',
  }))

  for (const run of await listRuns({}, root)) {
    resources.push({
      uri: `mt://run/${encodeURIComponent(run.runId)}`,
      name: `run ${run.runId}`,
      description: `Pipeline run (${run.status})`,
      mimeType: 'application/json',
    })
  }

  return { resources }
}

export async function handleResourcesRead(
  params: { uri: string },
  projectRoot?: string,
): Promise<ResourceReadResult> {
  const uri = params.uri

  if (uri.startsWith('mt://pipeline/')) {
    const { path } = parseContentUri(uri, 'mt://pipeline/')
    const filePath = resolveInsideRoot(resolveProjectRoot(projectRoot), path)
    const text = await readFile(filePath, 'utf-8')
    return { contents: [{ uri, mimeType: 'text/plain', text }] }
  }

  if (uri.startsWith('mt://run/')) {
    const runId = decodeURIComponent(uri.slice('mt://run/'.length))
    assertSafeRunId(runId)
    const runStore = new Store(join(resolveProjectRoot(projectRoot), '.mt', 'runs', runId))
    if (!(await runStore.exists('state.json'))) {
      throw new Error(`Run not found: ${runId}`)
    }
    const text = await runStore.read('state.json')
    return { contents: [{ uri, mimeType: 'application/json', text }] }
  }

  // Book/chapter resources go through the same core resolver as `book.read` /
  // `chapter.read`, so a URI and a tool call always answer with the same content.
  // Forms: `mt://book/<path>` and `mt://chapter/<path>?num=<n>[&lang=<code>]`.
  if (uri.startsWith('mt://book/')) {
    const { path } = parseContentUri(uri, 'mt://book/')
    const book = await readBookContent(resolveProjectRoot(projectRoot), path)
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(book) }] }
  }

  if (uri.startsWith('mt://chapter/')) {
    const { path, query } = parseContentUri(uri, 'mt://chapter/')
    const num = Number(query.num)
    if (!Number.isInteger(num) || num < 0) {
      throw new Error(`Invalid chapter URI: ${uri} (expected ?num=<non-negative integer>)`)
    }
    const chapter = await readChapterContent(resolveProjectRoot(projectRoot), path, num, {
      lang: query.lang,
    })
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(chapter) }] }
  }

  return {
    contents: [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify({ error: 'Unknown URI scheme' }),
      },
    ],
  }
}

/** A project-relative path with forward slashes, suitable for a URI tail. */
function toUriPath(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/')
}

/** Split `mt://<kind>/<path>[?key=value…]` into the project-relative path and its query. */
function parseContentUri(
  uri: string,
  prefix: string,
): {
  path: string
  query: Record<string, string>
} {
  const rest = uri.slice(prefix.length)
  const queryStart = rest.indexOf('?')
  const rawPath = decodeURIComponent(queryStart < 0 ? rest : rest.slice(0, queryStart))
  const query: Record<string, string> = {}
  if (queryStart >= 0) {
    for (const pair of rest.slice(queryStart + 1).split('&')) {
      const [key, value] = pair.split('=')
      if (key) query[decodeURIComponent(key)] = decodeURIComponent(value ?? '')
    }
  }
  return { path: rawPath, query }
}

/**
 * Read a project book: frontmatter + chapter index, optionally the markdown.
 * `path` is resolved inside the project root by the shared core resolver.
 */
export async function readBook(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<BookReadResult> {
  const path = readRequiredString(args, 'book.read', 'path')
  const content = args.content
  if (content !== undefined && typeof content !== 'boolean') {
    throw new Error("Invalid arguments for 'book.read': 'content' must be a boolean")
  }
  return readBookContent(projectRoot, path, { content })
}

/** Read one chapter of a project book as `{ num, title, body }`. */
export async function readChapter(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<ChapterReadResult> {
  const path = readRequiredString(args, 'chapter.read', 'path')
  const num = args.num
  if (typeof num !== 'number' || !Number.isInteger(num) || num < 0) {
    throw new Error(
      `Invalid arguments for 'chapter.read': 'num' must be a non-negative integer (got ${JSON.stringify(num)})`,
    )
  }
  const lang = args.lang
  if (lang !== undefined && (typeof lang !== 'string' || lang.trim() === '')) {
    throw new Error("Invalid arguments for 'chapter.read': 'lang' must be a non-empty string")
  }
  return readChapterContent(projectRoot, path, num, { lang })
}
