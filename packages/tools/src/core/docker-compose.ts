import { resolve } from 'node:path'
import { defineTool, itemArg, itemOf, setVariable, variableArg, withItem } from '@mt/core'
import type { Exchange, Tool } from '@mt/core'

import {
  DEFAULT_LT_IMAGE,
  DEFAULT_LT_JAVA_XMS,
  DEFAULT_LT_JAVA_XMX,
  DEFAULT_LT_MEM_LIMIT,
  DEFAULT_LT_PORT,
} from '../constants.js'
import { atomicWriteFile } from './fs-write.js'

/**
 * Docker-compose generator: emits a `docker-compose.yml` for the dev services a
 * pipeline needs (ollama / qdrant / lightrag / languagetool presets) plus optional
 * top-level `include:` entries. YAML is hand-rolled — no yaml dependency.
 */

/** Services with a built-in compose preset. */
export type DockerComposeService = 'ollama' | 'qdrant' | 'lightrag' | 'languagetool'

/** Overrides applied on top of a built-in service preset. */
export interface DockerComposeServicePreset {
  image?: string
  port?: number
  volume?: string
  /** Bind address prefix of the published port; loopback keeps the service local. */
  host?: string
  env?: Record<string, string>
  memLimit?: string
}

export interface DockerComposeEmitterOptions {
  /** Output file path, relative to the project root. Default: `./docker-compose.yml`. */
  outPath?: string
  /** Service presets to include (each rendered with a minimal image/ports/volumes). */
  services: DockerComposeService[]
  /** Other compose file paths merged via the top-level docker compose `include:` instruction. */
  include?: string[]
  /** Per-service overrides on top of the built-in presets. */
  presets?: Partial<Record<DockerComposeService, DockerComposeServicePreset>>
}

export interface DockerComposeOutput {
  /** Absolute path of the written file. */
  path: string
  services: DockerComposeService[]
  include: string[]
}

interface ServicePreset {
  image: string
  port: number
  volume?: string
  host?: string
  env?: Record<string, string>
  memLimit?: string
}

// constants-allow: typed with a module-local type
const SERVICE_PRESETS: Record<DockerComposeService, ServicePreset> = {
  ollama: { image: 'ollama/ollama', port: 11434, volume: 'ollama_data' },
  qdrant: { image: 'qdrant/qdrant', port: 6333, volume: 'qdrant_data' },
  // Placeholder image — pin a real LightRAG image before relying on this preset.
  lightrag: { image: 'lightrag/lightrag', port: 9621, volume: 'lightrag_data' },
  // Self-hosted grammar checker; loopback-only, pinned image, JVM heap bounded.
  languagetool: {
    image: DEFAULT_LT_IMAGE,
    port: DEFAULT_LT_PORT,
    host: '127.0.0.1',
    env: { Java_Xms: DEFAULT_LT_JAVA_XMS, Java_Xmx: DEFAULT_LT_JAVA_XMX },
    memLimit: DEFAULT_LT_MEM_LIMIT,
  },
}

function renderService(name: DockerComposeService, preset: ServicePreset): string {
  const lines = [
    `  ${name}:`,
    `    image: ${preset.image}`,
    '    restart: unless-stopped',
    '    ports:',
    `      - "${preset.host ? `${preset.host}:` : ''}${preset.port}:${preset.port}"`,
  ]
  if (preset.env && Object.keys(preset.env).length > 0) {
    lines.push('    environment:')
    for (const [key, value] of Object.entries(preset.env)) {
      lines.push(`      ${key}: "${value}"`)
    }
  }
  if (preset.memLimit) lines.push(`    mem_limit: ${preset.memLimit}`)
  if (preset.volume) {
    lines.push('    volumes:')
    lines.push(`      - ${preset.volume}:/data`)
  }
  return lines.join('\n')
}

function renderCompose(
  services: DockerComposeService[],
  include: string[],
  presets: Partial<Record<DockerComposeService, DockerComposeServicePreset>>,
): string {
  const blocks: string[] = ['services:']
  for (const service of services) {
    const preset: ServicePreset = { ...SERVICE_PRESETS[service], ...(presets[service] ?? {}) }
    blocks.push(renderService(service, preset))
  }
  if (include.length > 0) {
    blocks.push('include:')
    for (const path of include) {
      blocks.push(`  - ${path}`)
    }
  }
  blocks.push('')
  return blocks.join('\n')
}

/**
 * Build the compose file from `itemOf(env)` options and write it atomically.
 * `itemOf(env)` may be omitted; the factory `options` alone are enough.
 */
/** Variable carrying `{ path, services }` of the generated compose file. */
export const VAR_DOCKER_COMPOSE = 'dockerCompose'

export function dockerComposeEmitter(
  options: DockerComposeEmitterOptions,
): Tool<unknown, DockerComposeOutput> {
  const outPath = options.outPath ?? './docker-compose.yml'
  return defineTool<unknown, DockerComposeOutput>({
    name: 'docker-compose-emitter',
    version: '1.0.0',
    description:
      'Generates a docker-compose.yml with ollama/qdrant/lightrag service presets ' +
      'and optional top-level include: entries; written atomically relative to the project root.',
    args: [
      itemArg({
        required: false,
        description: 'input is ignored; the item is replaced by `{ path, services, include }`',
      }),
      variableArg({
        name: VAR_DOCKER_COMPOSE,
        type: 'object',
        direction: 'out',
        description: 'generated file `{ path, services }`',
      }),
    ],
    async invoke(env: Exchange<unknown>, ctx) {
      const projectRoot = ctx.run.global.project.root
      const targetPath = resolve(projectRoot, outPath)
      const include = options.include ?? []
      const content = renderCompose(options.services, include, options.presets ?? {})
      await atomicWriteFile(targetPath, content)
      return setVariable(
        withItem(env, { path: targetPath, services: options.services, include }),
        VAR_DOCKER_COMPOSE,
        { path: targetPath, services: options.services },
      )
    },
  })
}
