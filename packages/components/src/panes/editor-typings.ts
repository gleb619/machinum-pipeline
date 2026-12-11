/**
 * Monaco typing constants for the pipeline editor (plans T267, T447).
 *
 * Happy path: `PipelineCodeEditor` fetches the real `@mt/*` declaration files from
 * `GET /api/editor/typings` (`lib/editor-typings-api.ts`) and registers them at
 * `file:///node_modules/...`. Nothing is imported from `@mt/core` here: the component layer may
 * only use the HTTP API (steering/tech.md import layers).
 *
 * The curated string below is the last-resort fallback — used only when the request fails *and*
 * the `localStorage` cache is empty (first run while offline). It mirrors the real DSL shapes so
 * a fallback session does not invent a second API the way the old stub did (no
 * `definePipeline(name?: string)`, no `PipelineBuilder` in `subflow`/`fork` argument positions).
 */

/** Virtual path of the fallback ambient module (never a network URL). */
export const MT_CORE_TYPING_FILE = 'file:///node_modules/@mt/core/index.d.ts'

/**
 * Model URI. The TS worker implements only `fileExists`/`readFile` (no `directoryExists`), so
 * node-style `node_modules` walking cannot discover a package; a rooted `file:///` model plus the
 * explicit `paths` mapping below are what make `import '@mt/tools'` resolve.
 */
export const MT_EDITOR_MODEL_URI = 'file:///pipelines/current.ts'

/**
 * Compiler options mirrored from `tsconfig.base.json` (plus the `paths` bridge).
 *
 * `target: 'ESNext'` stands in for the repo's `ES2022`: the TypeScript build bundled with Monaco
 * 0.58 stops at `ES2020`, and `ESNext` (lib.esnext) is a superset. It also predates
 * `noUncheckedIndexedAccess`, which therefore cannot be enforced in the editor.
 */
export const MT_EDITOR_COMPILER_OPTIONS = {
  target: 'ESNext',
  module: 'ESNext',
  moduleResolution: 'NodeJs',
  strict: true,
  noImplicitAny: true,
  skipLibCheck: true,
  esModuleInterop: true,
  allowJs: false,
  noEmit: true,
  types: [] as string[],
  baseUrl: 'file:///',
  paths: { '@mt/*': ['node_modules/@mt/*/dist/index.d.ts'] },
}

export const MT_CORE_TYPINGS_FALLBACK = `// Curated fallback for @mt/core (T447). Replaced by the real declarations from
// GET /api/editor/typings as soon as they are available.
declare module '@mt/core' {
  export interface Exchange<T = unknown> {
    readonly id: string
    readonly item: T
    readonly items?: readonly T[]
    readonly meta: Readonly<Record<string, unknown>>
    readonly variables: Readonly<Record<string, unknown>>
  }

  export interface PipelineStep {
    readonly type: string
  }

  export interface Pipeline<T = unknown, O = unknown> {
    readonly id: string
    readonly steps: readonly PipelineStep[]
  }

  export interface PipelineBuilder<I = unknown, O = unknown> extends Pipeline<O> {
    from<T>(source: string): PipelineBuilder<T, O>
    flatMap<R>(fn: (item: I) => R[] | Promise<R[]>): PipelineBuilder<R, O>
    tap(fn: (exchange: Exchange<I>) => void | Promise<void>): PipelineBuilder<I, O>
    use<T, R>(tool: unknown, params?: unknown): PipelineBuilder<R, O>
    subflow(pipeline: Pipeline<I, unknown>): PipelineBuilder<I, O>
    subflow(source: string, pipeline: Pipeline<unknown, unknown>): PipelineBuilder<I, O>
    fork(...pipelines: readonly Pipeline[]): PipelineBuilder<I, O>
    forkSync(...pipelines: readonly Pipeline[]): PipelineBuilder<I, O>
    to<T>(target: string): PipelineBuilder<I, O>
    config(options: Record<string, unknown>): PipelineBuilder<I, O>
    parallel(value?: boolean): PipelineBuilder<I, O>
  }

  export interface ProcessBuilder {
    parallel(value?: boolean): ProcessBuilder
    config(options: Record<string, unknown>): ProcessBuilder
  }

  export interface Tool<I = unknown, O = unknown> {
    readonly name: string
    invoke(exchange: Exchange<I>, ctx?: unknown): Exchange<O> | Promise<Exchange<O>>
  }

  export interface PipelineLog {
    (message: string, meta?: Record<string, unknown>): void
    info(message: string, meta?: Record<string, unknown>): void
    warn(message: string, meta?: Record<string, unknown>): void
    error(message: string, meta?: Record<string, unknown>): void
    debug(message: string, meta?: Record<string, unknown>): void
  }

  export const log: PipelineLog

  export function definePipeline<I = unknown, O = unknown>(config?: { id?: string }): PipelineBuilder<I, O>
  export function pipe<I = unknown, O = unknown>(config?: { id?: string }): PipelineBuilder<I, O>
  export function defineProcess(
    pipelines: readonly Pipeline[],
    options?: Record<string, unknown>,
  ): ProcessBuilder
  export function defineTool<I = unknown, O = unknown>(
    spec: Tool<I, O> & { version?: string; description?: string },
  ): Tool<I, O>
  export function getVariable<T = unknown>(exchange: Exchange<unknown>, name: string): T | undefined
  export function withMeta<T>(exchange: Exchange<T>, meta: Record<string, unknown>): Exchange<T>
  export function withItem<T, R>(exchange: Exchange<T>, item: R): Exchange<R>
  export function itemsOf<T = unknown>(exchange: Exchange<unknown>): readonly T[] | undefined
  export function batchMembersOf<T = unknown>(exchange: Exchange<unknown>): readonly Exchange<T>[] | undefined
}

// Shorthand ambient modules: the shipped packages are declaration-only for the editor, so an
// unresolved import must not block editing when the real bundle never arrived.
declare module '@mt/tools'
declare module '@mt/waypoint'
declare module '@mt/filters'
`
