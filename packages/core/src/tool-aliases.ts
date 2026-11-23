import { annotate, annotationsOf, useCase } from './annotation.js'
import type { Tool } from './types.js'

const TOOL_ALIAS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** One programmatic tool alias. */
export interface ToolAliasEntry {
  readonly alias: string
  readonly target: Tool<unknown, unknown>
  readonly description?: string
}

function assertValidAlias(alias: string): void {
  if (typeof alias !== 'string' || !TOOL_ALIAS_PATTERN.test(alias)) {
    throw new Error(
      `Invalid tool alias '${String(alias)}' — expected letters, digits, '.', '_' or '-', starting with a letter or digit`,
    )
  }
}

/**
 * Same tool across module graphs (src + dist imported in one process). Tool names are
 * unique inside this workspace, so equal name+version means the alias is already set up.
 */
function sameTool(a: Tool<unknown, unknown>, b: Tool<unknown, unknown>): boolean {
  return a === b || (a.name === b.name && a.version === b.version)
}

function createFacade(entry: ToolAliasEntry): Tool<unknown, unknown> {
  const facade: Tool<unknown, unknown> = {
    ...entry.target,
    name: entry.alias,
    description: entry.description ?? `Alias for '${entry.target.name}'`,
  }
  const annotations = annotationsOf(entry.target)
  return annotations.length > 0 ? annotate(facade, ...annotations) : facade
}

/** In-process registry for programmatic tool aliases. */
export class ToolAliasRegistry {
  private readonly entries = new Map<string, ToolAliasEntry>()

  register(alias: string, target: Tool<unknown, unknown>, description?: string): ToolAliasEntry {
    assertValidAlias(alias)
    const existing = this.entries.get(alias)
    if (existing) {
      if (sameTool(existing.target, target)) return existing
      throw new Error(
        `Tool alias '${alias}' already registered for tool '${existing.target.name}'; refusing to alias '${target.name}'`,
      )
    }
    const entry = Object.freeze({ alias, target, description })
    this.entries.set(alias, entry)
    return entry
  }

  resolve(alias: string): Tool<unknown, unknown> | undefined {
    return this.entries.get(alias)?.target
  }

  entry(alias: string): ToolAliasEntry | undefined {
    return this.entries.get(alias)
  }

  has(alias: string): boolean {
    return this.entries.has(alias)
  }

  list(): ToolAliasEntry[] {
    return [...this.entries.values()]
  }

  reset(): void {
    this.entries.clear()
  }
}

/** Process-wide tool alias registry. */
export const toolAliases = new ToolAliasRegistry()

/** Builder returned by {@link defineToolAlias}. */
export interface ToolAliasBuilder {
  to(target: Tool<unknown, unknown> | string): ToolAliasBuilder
  describe(text: string): ToolAliasBuilder
  register(): Tool<unknown, unknown>
}

class ToolAliasBuilderImpl implements ToolAliasBuilder {
  private target: Tool<unknown, unknown> | undefined
  private description: string | undefined

  constructor(private readonly alias: string) {
    assertValidAlias(alias)
  }

  to(target: Tool<unknown, unknown> | string): ToolAliasBuilder {
    if (typeof target === 'string') {
      const resolved = toolAliases.resolve(target)
      if (!resolved) {
        throw new Error(
          `Unknown tool alias '${target}' — pass the Tool instance or register that alias first`,
        )
      }
      this.target = resolved
      return this
    }
    this.target = target
    return this
  }

  describe(text: string): ToolAliasBuilder {
    this.description = text
    return this
  }

  register(): Tool<unknown, unknown> {
    if (!this.target) {
      throw new Error(
        `Tool alias '${this.alias}' has no target — call .to(tool) before .register()`,
      )
    }
    return createFacade(toolAliases.register(this.alias, this.target, this.description))
  }
}

/** Start a programmatic tool-alias definition. */
export function defineToolAlias(alias: string): ToolAliasBuilder {
  return new ToolAliasBuilderImpl(alias)
}

/** Resolve a registered tool alias, throwing a list of known aliases when absent. */
export function resolveToolAlias(alias: string): Tool<unknown, unknown> {
  const resolved = toolAliases.resolve(alias)
  if (resolved) return resolved
  const known = toolAliases
    .list()
    .map((entry) => entry.alias)
    .sort()
  throw new Error(
    `Unknown tool alias '${alias}' — known aliases: ${known.length > 0 ? known.join(', ') : '<none>'}`,
  )
}

/** Every registered tool alias, in registration order. */
export function listToolAliases(): ToolAliasEntry[] {
  return toolAliases.list()
}

const programmaticAliasUseCase = useCase('UC085', {
  name: 'Define and use programmatic aliases',
  description: 'Register transparent tool, waypoint and scheme aliases through builder APIs.',
})

annotate(defineToolAlias, programmaticAliasUseCase)
