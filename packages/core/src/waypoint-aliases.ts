import { annotate, useCase } from './annotation.js'
import type { UriAliasEntry } from './uri.js'
import { registry } from './uri.js'

/**
 * Programmatic waypoint aliases — the builder equivalent of mt.json `"uris"` entries.
 *
 * @example
 * defineWaypointAlias('@en').to('md://./chapters/en').describe('English chapters').register()
 */
export interface WaypointAliasBuilder {
  to(target: string): WaypointAliasBuilder
  describe(text: string): WaypointAliasBuilder
  register(): string
}

/**
 * Start a code-registered `@name` waypoint alias builder.
 */
export function defineWaypointAlias(name: string): WaypointAliasBuilder {
  let target: string | undefined
  let description: string | undefined
  const builder: WaypointAliasBuilder = {
    to(next: string): WaypointAliasBuilder {
      target = next
      return builder
    },
    describe(text: string): WaypointAliasBuilder {
      description = text
      return builder
    },
    register(): string {
      if (target === undefined) {
        throw new Error(
          `Waypoint alias '${name}' has no target; call .to('<uri>') before .register()`,
        )
      }
      return registry.registerUriAlias(name, target, description).target
    },
  }
  return builder
}

/**
 * Resolve a code-registered waypoint alias to its target URI.
 */
export function resolveWaypointAlias(name: string): string {
  return registry.resolveUriAlias(name)
}

/**
 * List all code-registered waypoint aliases in insertion order.
 */
export function listWaypointAliases(): UriAliasEntry[] {
  return registry.listUriAliases()
}

/**
 * Programmatic scheme aliases — the builder equivalent of the built-in alias table
 * in `@mt/waypoint`. An alias shares the canonical scheme's Source/Target factories.
 */
export interface SchemeAliasBuilder {
  to(canonical: string): SchemeAliasBuilder
  describe(text: string): SchemeAliasBuilder
  register(): string
}

/**
 * Start a code-registered scheme alias builder.
 */
export function defineSchemeAlias(alias: string): SchemeAliasBuilder {
  let canonical: string | undefined
  let description: string | undefined
  const builder: SchemeAliasBuilder = {
    to(next: string): SchemeAliasBuilder {
      canonical = next
      return builder
    },
    describe(text: string): SchemeAliasBuilder {
      description = text
      return builder
    },
    register(): string {
      if (canonical === undefined) {
        throw new Error(
          `Scheme alias '${alias}' has no canonical target; call .to('<scheme>') before .register()`,
        )
      }
      registry.registerSchemeAlias(alias, canonical, description)
      return canonical
        .trim()
        .replace(/:\/\/$/, '')
        .toLowerCase()
    },
  }
  return builder
}

const programmaticAliasUseCase = useCase('UC085', {
  name: 'Define and use programmatic aliases',
  description: 'Register transparent tool, waypoint and scheme aliases through builder APIs.',
})

annotate(defineWaypointAlias, programmaticAliasUseCase)
annotate(defineSchemeAlias, programmaticAliasUseCase)
