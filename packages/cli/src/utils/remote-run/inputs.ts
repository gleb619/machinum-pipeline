import { readFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { isPipeline, isProcess } from '@mt/core'
import type { Pipeline, Process } from '@mt/core'
import type { RemoteHealth } from '../remote-client.js'
import { LOCAL_INPUT_SCHEMES } from './types.js'

function toPosixPath(path: string): string {
  return path.split(sep).join('/')
}

export function relativePipeline(root: string, pipelineFile: string): string {
  const absolute = resolve(root, pipelineFile)
  const path = toPosixPath(relative(root, absolute))
  if (path === '' || path.startsWith('../') || path === '..' || isAbsolute(path)) {
    throw new Error(`Pipeline is outside the project root: ${pipelineFile}`)
  }
  return path
}

/**
 * Refuse a local source the remote cannot receive. The sync scope only ships
 * relative inputs; an absolute or parent-traversing input would make the remote
 * run silently read a different file (or fail later), so fail before starting.
 */
export async function assertShippableInputs(
  projectRoot: string,
  pipelineFile: string,
): Promise<void> {
  const source = await readFile(resolve(projectRoot, pipelineFile), 'utf8')
  const pattern = /\.from\s*\(\s*['"]([^'"]+)['"]/g
  let match = pattern.exec(source)
  while (match) {
    const uri = match[1]
    if (uri !== undefined) assertShippableUri(uri)
    match = pattern.exec(source)
  }
}

function assertShippableUri(uri: string): void {
  const parsed = /^([a-z][a-z0-9+.-]*):\/\/([^?#]+)/i.exec(uri)
  const scheme = parsed?.[1]?.toLowerCase()
  const rawPath = parsed?.[2]
  if (scheme === undefined || rawPath === undefined) return
  if (!LOCAL_INPUT_SCHEMES.has(scheme)) return
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    // Keep the literal path; traversal checks still apply.
  }
  const normalized = decoded.replace(/^\.\//, '')
  if (
    normalized.startsWith('/') ||
    normalized.startsWith('~') ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized === '..' ||
    normalized.startsWith('../')
  ) {
    throw new Error(
      `Input not shippable: ${uri}. Use a path relative to the project root so the remote can receive it.`,
    )
  }
}

function collectToolNames(runnable: Pipeline | Process): string[] {
  const pipelines = isProcess(runnable) ? runnable.pipelines : [runnable]
  const names = new Set<string>()
  const visit = (pipeline: Pipeline): void => {
    for (const step of pipeline.steps) {
      if (step.type === 'tool') {
        const name = step.config.name
        if (typeof name === 'string') names.add(name)
      }
      const nested = step.config.pipeline
      if (isPipeline(nested)) visit(nested)
      const branches = step.config.pipelines
      if (Array.isArray(branches)) {
        for (const branch of branches) if (isPipeline(branch)) visit(branch)
      }
    }
  }
  for (const pipeline of pipelines) visit(pipeline)
  return [...names]
}

type CapabilityName = keyof NonNullable<RemoteHealth['capabilities']> & string

function requiredCapabilities(tool: string): CapabilityName[] {
  const lower = tool.toLowerCase()
  const required: CapabilityName[] = []
  if (lower.includes('browser-translate') || lower.includes('browsertranslate')) {
    required.push('chrome')
  }
  if (lower.includes('docker') || lower.includes('container')) required.push('docker')
  if (lower.includes('playwright')) required.push('playwright')
  return required
}

/** Fail fast when the remote cannot run a declared tool. Unknown tools pass. */
export function assertCapabilities(runnable: Pipeline | Process, health: RemoteHealth): void {
  const capabilities = health.capabilities
  if (!capabilities) return
  for (const tool of collectToolNames(runnable)) {
    for (const capability of requiredCapabilities(tool)) {
      if (!capabilities[capability]) {
        throw new Error(
          `Remote is missing capability '${capability}' required by tool '${tool}' (${health.version ?? 'unknown version'})`,
        )
      }
    }
  }
}
