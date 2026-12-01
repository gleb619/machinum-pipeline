import { toExchange } from '../exchange.js'
import type {
  Exchange,
  ExchangeInput,
  Source,
  SourceContext,
  Target,
  TargetContext,
  WaypointSourceHooks,
  WaypointTargetHooks,
} from '../types.js'
import { registry } from '../uri.js'

/**
 * Compose a new Source from an existing Source (or URI string), adding
 * lifecycle/filter hooks around it. The wrapper passes `uri` and `lifestyle`
 * through unchanged, and exposes `resume` only when the inner source has one.
 *
 * @example
 * // Keep only chapters matching a predicate, wrap any jsonl:// input
 * const filtered = defineWaypoint<Chapter>('jsonl://./chapters.jsonl', {
 *   filter: (env) => itemOf<Chapter>(env).title.startsWith('Part 1:'),
 * })
 */
export function defineWaypoint<T>(
  base: Source<T> | string,
  hooks: WaypointSourceHooks<T>,
): Source<T>
/**
 * Compose a new Target from an existing Target (or URI string), adding
 * lifecycle/filter hooks around it. The inner `checkpoint(ctx)` hook is
 * forwarded ONLY when the inner target implements it — the wrapper never
 * invents one (targets that commit atomically on close must stay checkpoint-less).
 */
export function defineWaypoint<T>(
  base: Target<T> | string,
  hooks: WaypointTargetHooks<T>,
): Target<T>
export function defineWaypoint<T>(
  base: Source<T> | Target<T> | string,
  hooks: WaypointSourceHooks<T> & WaypointTargetHooks<T>,
): Source<T> | Target<T> {
  const inner = resolveWaypointBase<T>(base)
  if (typeof (inner as Source<T>).start === 'function') {
    return wrapWaypointSource(inner as Source<T>, hooks)
  }
  return wrapWaypointTarget(inner as Target<T>, hooks)
}

/**
 * Resolve a `base` argument: strings try `resolveSource` first and fall back
 * to `resolveTarget`; instances pass through.
 */
function resolveWaypointBase<T>(base: Source<T> | Target<T> | string): Source<T> | Target<T> {
  if (typeof base !== 'string') return base
  try {
    return registry.resolveSource<T>(base)
  } catch {
    return registry.resolveTarget<T>(base)
  }
}

/** Wrap a Source with `WaypointSourceHooks`; `resume` exists only if the inner source has one. */
function wrapWaypointSource<T>(inner: Source<T>, hooks: WaypointSourceHooks<T>): Source<T> {
  const wrapper: Source<T> = {
    uri: inner.uri,
    lifestyle: inner.lifestyle,
    async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<T>> {
      await hooks.onStart?.(ctx)
      for await (const raw of inner.start(ctx)) {
        const env = toExchange(raw)
        if (hooks.filter && !(await hooks.filter(env))) continue
        await hooks.onItem?.(env)
        yield env
      }
    },
  }
  const innerResume = inner.resume
  if (innerResume) {
    wrapper.resume = async function* (
      ctx: SourceContext,
      cursor: unknown,
    ): AsyncIterable<ExchangeInput<T>> {
      for await (const raw of innerResume.call(inner, ctx, cursor)) {
        const env = toExchange(raw)
        if (hooks.filter && !(await hooks.filter(env))) continue
        await hooks.onItem?.(env)
        yield env
      }
    }
  }
  return wrapper
}

/** Wrap a Target with `WaypointTargetHooks`; forwards `checkpoint` only if the inner target has it. */
function wrapWaypointTarget<T>(inner: Target<T>, hooks: WaypointTargetHooks<T>): Target<T> {
  const wrapper: Target<T> = {
    uri: inner.uri,
    async open(ctx: TargetContext): Promise<void> {
      await inner.open(ctx)
      await hooks.onOpen?.(ctx)
    },
    async write(env: Exchange<T>, ctx: TargetContext): Promise<void> {
      if (hooks.filter && !(await hooks.filter(env))) return
      await inner.write(env, ctx)
      await hooks.onWrite?.(env)
    },
    async close(ctx: TargetContext): Promise<void> {
      await inner.close(ctx)
      await hooks.onClose?.(ctx)
    },
  }
  const innerCheckpoint = inner.checkpoint
  if (innerCheckpoint) {
    wrapper.checkpoint = (ctx: TargetContext) => innerCheckpoint.call(inner, ctx)
  }
  return wrapper
}
