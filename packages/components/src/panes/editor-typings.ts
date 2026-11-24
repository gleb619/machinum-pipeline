/**
 * Curated `@mt/core` pipeline DSL surface for Monaco (plan T267, layout.md §10.4).
 *
 * Bundled with the editor chunk, so completion works offline: no CDN, no filesystem read. The
 * component layer may only use the HTTP API (steering/tech.md import layers), so the signature is
 * maintained here instead of importing `@mt/core` types.
 */

export const MT_CORE_TYPING_FILE = 'file:///node_modules/@mt/core/index.d.ts'

export const MT_CORE_TYPINGS = `// Curated @mt/core DSL (Studio read-only editor, v1).
declare module '@mt/core' {
  export interface Exchange<T = unknown> {
    readonly id: string
    readonly item: T
    readonly items?: readonly T[]
    readonly meta: Readonly<Record<string, unknown>>
    readonly variables: Readonly<Record<string, unknown>>
  }

  export interface PipelineBuilder<T = unknown, R = unknown> {
    from(uri: string, options?: Record<string, unknown>): PipelineBuilder<T, R>
    flatMap<U = unknown>(fn: (exchange: Exchange<T>) => U | Promise<U>): PipelineBuilder<U, R>
    tap(fn: (exchange: Exchange<T>) => void | Promise<void>): PipelineBuilder<T, R>
    use(tool: unknown): PipelineBuilder<T, R>
    subflow(uri: string, pipeline?: PipelineBuilder<unknown, unknown>): PipelineBuilder<T, R>
    fork(pipeline: PipelineBuilder<unknown, unknown>): PipelineBuilder<T, R>
    to(uri: string, options?: Record<string, unknown>): PipelineBuilder<T, R>
    config(options: Record<string, unknown>): PipelineBuilder<T, R>
  }

  export interface PipelineLog {
    (message: string, meta?: Record<string, unknown>): void
    info(message: string, meta?: Record<string, unknown>): void
    warn(message: string, meta?: Record<string, unknown>): void
    error(message: string, meta?: Record<string, unknown>): void
    debug(message: string, meta?: Record<string, unknown>): void
  }

  export const log: PipelineLog

  export function definePipeline<T = unknown, R = unknown>(
    name?: string,
  ): PipelineBuilder<T, R>
}

declare function definePipeline<T = unknown, R = unknown>(
  name?: string,
): import('@mt/core').PipelineBuilder<T, R>

declare const log: import('@mt/core').PipelineLog
`
