import type { ComposableTool, ToolArg } from '@mt/core'

/**
 * Attach declared args to a composable tool. `defineComposableTool` builds its Tool without an
 * `args` option, and every `.with()` override rebuilds the tool object, so the declaration is set
 * on the built tool and re-set on each derivative (which would otherwise drop it).
 */
export function withDeclaredArgs<I, O, S extends string>(
  tool: ComposableTool<I, O, S>,
  args: readonly ToolArg[],
): ComposableTool<I, O, S> {
  const declared = Object.freeze([...args])
  const derive = tool.with.bind(tool)
  return {
    ...tool,
    args: declared,
    with: (overrides) => withDeclaredArgs(derive(overrides), args),
  }
}
