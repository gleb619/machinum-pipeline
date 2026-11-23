/**
 * Built-in tool aliases — single source of truth.
 *
 * Declare every built-in tool alias here, in {@link BUILTIN_TOOL_ALIASES}, and register
 * it through `defineToolAlias()`. Never call `defineToolAlias()` inline in another module:
 * this table is the one place where the package's alias names are visible, reviewed and
 * collision-checked at import time.
 *
 * `@mt/tools` imports this module for its side effect, so importing the package registers
 * the aliases. Same-name/version tools from a second module graph are treated as the same
 * target (idempotent), and a duplicate alias pointing at a different tool is a hard error.
 */
import { type Tool, defineToolAlias } from '@mt/core'
import { contextShrink } from './core/llm-context.js'

/**
 * Built-in alias name → Tool instance. The alias is a second name for the tool: the facade
 * keeps `invoke`/`cacheable`/`idempotent`/`args` and the target's annotations.
 */
export const BUILTIN_TOOL_ALIASES: Readonly<Record<string, Tool<unknown, unknown>>> = {
  /** Short second name for the `context-window` tool (exported as `contextShrink`). */
  'context-shrink': contextShrink as Tool<unknown, unknown>,
}

for (const [alias, target] of Object.entries(BUILTIN_TOOL_ALIASES)) {
  defineToolAlias(alias).to(target).describe(`Built-in alias for '${target.name}'`).register()
}
