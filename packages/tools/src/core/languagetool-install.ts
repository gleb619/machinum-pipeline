import { execFile } from 'node:child_process'
import {
  category,
  defineTool,
  itemArg,
  itemOf,
  setVariable,
  tool,
  useCase,
  variableArg,
  wait,
  withItem,
} from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'

import {
  DEFAULT_LT_IMAGE,
  DEFAULT_LT_JAVA_XMS,
  DEFAULT_LT_JAVA_XMX,
  DEFAULT_LT_MEM_LIMIT,
  DEFAULT_LT_PORT,
  DEFAULT_LT_TIMEOUT_MS,
  DEFAULT_LT_URL,
} from '../constants.js'
import { dockerComposeEmitter } from './docker-compose.js'
import { languagetoolHealth } from './languagetool.js'
import { readCtx } from './llm-config.js'

/**
 * `languagetool-install` — provision the self-hosted LanguageTool server:
 * write the compose file, optionally pull the image and start the container, then
 * probe readiness (`GET /v2/languages`). The docker runner is injectable, so unit
 * tests need no docker.
 */

export interface DockerCommandResult {
  stdout: string
  stderr: string
  exitCode: number
  error?: string
}

/** Runs one docker argv (never a shell string). */
export type DockerRunner = (args: string[], cwd: string) => Promise<DockerCommandResult>

export function createDockerRunner(bin = 'docker'): DockerRunner {
  return (args, cwd) =>
    new Promise((resolve) => {
      execFile(bin, args, { cwd }, (error, stdout, stderr) => {
        const code = error?.code
        resolve({
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          exitCode: typeof code === 'number' ? code : error ? 1 : 0,
          ...(error && typeof code !== 'number' ? { error: error.message } : {}),
        })
      })
    })
}

/** Variable carrying the server descriptor of the install tool. */
export const VAR_LT_SERVER = 'languagetoolServer'

export interface LanguageToolInstallResult {
  ok: boolean
  baseUrl: string
  image: string
  languageCount?: number
  composePath: string
  error?: string
}

export interface LanguageToolInstallOptions {
  /** Compose file path, relative to the project root. Default `./docker-compose.yml`. */
  outPath?: string
  /** Server base URL. Default `MT_LT_URL` / `http://127.0.0.1:8010`. */
  baseUrl?: string
  image?: string
  port?: number
  javaXms?: string
  javaXmx?: string
  memLimit?: string
  /** Pull the image before starting. Default false. */
  pull?: boolean
  /** Run `docker compose up -d`. Default true. */
  start?: boolean
  docker?: DockerRunner
  /** Readiness attempts (first probe included). Default 20. */
  readinessAttempts?: number
  readinessDelayMs?: number
  timeoutMs?: number
  fetch?: typeof fetch
}

function dockerMessage(result: DockerCommandResult): string {
  const detail = result.error ?? result.stderr.trim() ?? result.stdout.trim()
  return detail === '' ? `exit ${result.exitCode}` : detail
}

export function languagetoolInstallTool(
  options: LanguageToolInstallOptions = {},
): Tool<unknown, LanguageToolInstallResult> {
  return defineTool<unknown, LanguageToolInstallResult>({
    name: 'languagetool-install',
    version: '1.0.0',
    description:
      'Provisions a self-hosted LanguageTool server: writes a docker-compose.yml with a ' +
      'loopback-only languagetool service (pinned image, bounded JVM heap), optionally pulls ' +
      'the image / runs `docker compose up -d`, and waits for GET /v2/languages. Records the ' +
      'languagetoolServer variable; readiness failure returns ok:false with an actionable message.',
    annotations: [
      tool('TL280', {
        name: 'languagetool-install',
        description: 'Composes and starts the local LanguageTool server, then probes readiness.',
        refs: ['UC057'],
      }),
      useCase('UC057'),
      category(['pipeline']),
    ],
    args: [
      itemArg({
        required: false,
        description: 'input is ignored; the item is replaced by the install result',
      }),
      variableArg({
        name: VAR_LT_SERVER,
        type: 'object',
        direction: 'out',
        description: 'provisioned server `{ ok, baseUrl, image, composePath, languageCount? }`',
      }),
    ],
    async invoke(
      env: Exchange<unknown>,
      ctx: ToolContext,
    ): Promise<Exchange<LanguageToolInstallResult>> {
      const view = readCtx(ctx)
      const projectRoot = view.projectRoot
      const baseUrl = options.baseUrl ?? view.env.MT_LT_URL ?? DEFAULT_LT_URL
      const image = options.image ?? view.env.MT_LT_IMAGE ?? DEFAULT_LT_IMAGE
      const port = options.port ?? DEFAULT_LT_PORT

      const emitter = dockerComposeEmitter({
        ...(options.outPath !== undefined ? { outPath: options.outPath } : {}),
        services: ['languagetool'],
        presets: {
          languagetool: {
            image,
            port,
            host: '127.0.0.1',
            env: {
              Java_Xms: options.javaXms ?? DEFAULT_LT_JAVA_XMS,
              Java_Xmx: options.javaXmx ?? DEFAULT_LT_JAVA_XMX,
            },
            memLimit: options.memLimit ?? DEFAULT_LT_MEM_LIMIT,
          },
        },
      })
      const composed = await emitter.invoke(env, ctx)
      const composePath = itemOf(composed).path
      const docker = options.docker ?? createDockerRunner()
      const timeoutMs = options.timeoutMs ?? DEFAULT_LT_TIMEOUT_MS

      const publish = (result: LanguageToolInstallResult): Exchange<LanguageToolInstallResult> =>
        setVariable(withItem(env, result), VAR_LT_SERVER, result)

      const fail = (message: string): Exchange<LanguageToolInstallResult> => {
        view.logger?.error(`languagetool-install: ${message}`, { baseUrl, composePath })
        return publish({ ok: false, baseUrl, image, composePath, error: message })
      }

      if (options.pull === true) {
        const pulled = await docker(['pull', image], projectRoot)
        if (pulled.exitCode !== 0) return fail(`docker pull failed: ${dockerMessage(pulled)}`)
      }

      if (options.start !== false) {
        const started = await docker(['compose', '-f', composePath, 'up', '-d'], projectRoot)
        if (started.exitCode !== 0) {
          return fail(
            `docker compose up failed: ${dockerMessage(started)} — run ` +
              `'docker compose -f ${composePath} up -d' manually`,
          )
        }
      }

      const attempts = Math.max(1, options.readinessAttempts ?? 20)
      const delayMs = Math.max(0, options.readinessDelayMs ?? 1000)
      const probe = (): ReturnType<typeof languagetoolHealth> =>
        languagetoolHealth(baseUrl, {
          ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
          timeoutMs,
        })
      let health = await probe()
      for (let attempt = 1; !health.ok && attempt < attempts; attempt++) {
        await wait(delayMs)
        health = await probe()
      }

      if (!health.ok) {
        return fail(
          `LanguageTool server not reachable at ${health.baseUrl}: ` +
            `${health.error ?? 'unknown error'} — run 'docker compose up -d' and check MT_LT_URL`,
        )
      }

      const result: LanguageToolInstallResult = {
        ok: true,
        baseUrl: health.baseUrl,
        image,
        composePath,
        ...(health.languageCount !== undefined ? { languageCount: health.languageCount } : {}),
      }
      view.logger?.info('languagetool-install: server ready', {
        baseUrl: result.baseUrl,
        languageCount: result.languageCount,
      })
      return publish(result)
    },
  })
}

/** Default install tool. */
export const languagetoolInstall = languagetoolInstallTool()
