import { type Annotation, annotate } from '../annotation.js'
import type {
  ComposableTool,
  Exchange,
  Source,
  Target,
  Tool,
  ToolArg,
  ToolContext,
} from '../types.js'
import { registry } from '../uri.js'

/**
 * Define a tool.
 */
export function defineTool<I, O>(config: {
  name: string
  version: string
  description: string
  invoke: (ex: Exchange<I>, ctx: ToolContext) => Promise<Exchange<O>>
  cacheable?: boolean
  idempotent?: boolean
  /** Runtime annotations (`tool(...)`, `useCase(...)`) attached to the returned Tool. */
  annotations?: readonly Annotation[]
  /** Declared inputs/outputs of the tool (item/meta/variable). */
  args?: readonly ToolArg[]
}): Tool<I, O> {
  const created: Tool<I, O> = {
    name: config.name,
    version: config.version,
    description: config.description,
    invoke: config.invoke,
    cacheable: config.cacheable,
    idempotent: config.idempotent,
    args: config.args,
  }
  return annotate(created, ...(config.annotations ?? []))
}

/**
 * Define a source from a URI string.
 * Resolves the URI via the registry to find the appropriate source implementation.
 */
export function defineSource<T>(uri: string): Source<T> {
  return registry.resolveSource<T>(uri)
}

/**
 * Define a target from a URI string.
 * Resolves the URI via the registry to find the appropriate target implementation.
 */
export function defineTarget<T>(uri: string): Target<T> {
  return registry.resolveTarget<T>(uri)
}

/**
 * Shorthand: source(uri) — calls defineSource.
 */
export function source<T>(uri: string): Source<T> {
  return defineSource<T>(uri)
}

/**
 * Shorthand: target(uri) — calls defineTarget.
 */
export function target<T>(uri: string): Target<T> {
  return defineTarget<T>(uri)
}

/** A plain function usable wherever a slot Tool is expected. */
export type ToolFn<I = unknown, O = unknown> = (
  ex: Exchange<I>,
  ctx: ToolContext,
) => Promise<Exchange<O>>

/**
 * Compose tools into one sequential Tool: each tool's output envelope feeds the next.
 * Result is a plain Tool, so `.use(chain(...))` works unchanged.
 */
export function chain<I = unknown, O = unknown>(
  name: string,
  ...tools: Array<Tool<never, unknown> | Tool<unknown, unknown>>
): Tool<I, O> {
  const steps = tools as Tool<unknown, unknown>[]
  return defineTool<I, O>({
    name,
    version: '1.0.0',
    description: `Chain: ${steps.map((t) => t.name).join(' -> ')}`,
    async invoke(ex, ctx) {
      let current = ex as unknown as Exchange<unknown>
      for (const tool of steps) current = await tool.invoke(current, ctx)
      return current as unknown as Exchange<O>
    },
  })
}

/**
 * Define a tool as sequential slots (object key order = execution order).
 * Pipeline authors swap parts via `tool.with({ slot: otherTool | fn })`.
 */
export function defineComposableTool<I, O, S extends string>(config: {
  name: string
  version: string
  description: string
  slots: Record<S, Tool<never, unknown> | Tool<unknown, unknown>>
}): ComposableTool<I, O, S> {
  const slots = Object.freeze({ ...config.slots }) as ComposableTool<I, O, S>['slots']
  const names = Object.keys(slots) as S[]
  const base = defineTool<I, O>({
    name: config.name,
    version: config.version,
    description: config.description,
    async invoke(ex, ctx) {
      let current = ex as unknown as Exchange<unknown>
      for (const key of names) {
        current = await (slots[key] as Tool<unknown, unknown>).invoke(current, ctx)
      }
      return current as unknown as Exchange<O>
    },
  })
  return {
    ...base,
    slots,
    with(overrides) {
      const next = { ...slots } as Record<S, Tool<never, unknown> | Tool<unknown, unknown>>
      for (const key of Object.keys(overrides) as S[]) {
        const repl = overrides[key]
        if (repl === undefined) continue
        if (!(key in slots)) {
          throw new Error(`Tool '${config.name}' has no slot '${key}' (slots: ${names.join(', ')})`)
        }
        if (typeof repl === 'function') {
          next[key] = defineTool<unknown, unknown>({
            name: `${config.name}:${key}`,
            version: config.version,
            description: `Override of slot '${key}'`,
            invoke: repl as ToolFn,
          })
        } else {
          next[key] = repl as Tool<unknown, unknown>
        }
      }
      return defineComposableTool<I, O, S>({ ...config, slots: next })
    },
  }
}
