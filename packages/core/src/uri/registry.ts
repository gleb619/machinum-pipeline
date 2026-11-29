import type { Settings } from '../types.js'
import type { BufferWriter, BufferWriterFactory, Source, Splitter, Target } from '../types.js'
import type { ParsedUri, UriAliases } from '../types.js'
import {
  ALIAS_PREFIX,
  EVENT_DEFAULT_NAME,
  EVENT_SHORTCUT_PREFIX,
  MAX_URI_ALIAS_DEPTH,
  SCHEME_NAME_PATTERN,
  normalizeSchemeName,
  normalizeUriAliasName,
} from './constants.js'
import { parseQueryString, replaceQueryParam } from './parse.js'

/**
 * URI registry — maps URI schemes to Source/Target factories.
 *
 * Also resolves named URI shortcuts (aliases): strings starting with '@'
 * (e.g. '@en') are looked up in the project's "uris" table from mt.json
 * settings. Everything else is treated as a plain URI.
 */

/**
 * Factory function that creates a Source from a parsed URI.
 */
export type SourceFactory<T> = (uri: ParsedUri) => Source<T>

/**
 * Factory function that creates a Target from a parsed URI.
 */
export type TargetFactory<T> = (uri: ParsedUri) => Target<T>

/**
 * A code-registered `@name` waypoint alias and the URI it resolves to.
 */
export interface UriAliasEntry {
  alias: string
  target: string
  description?: string
}

/**
 * A code-registered scheme alias and the canonical scheme it resolves to.
 */
export interface SchemeAliasEntry {
  alias: string
  target: string
}

/**
 * URI registry singleton.
 */
export class UriRegistry {
  private sources = new Map<string, SourceFactory<unknown>>()
  private targets = new Map<string, TargetFactory<unknown>>()
  private splitters = new Map<string, Splitter<unknown>>()
  private bufferWriters = new Map<string, BufferWriterFactory>()
  private uriAliases = new Map<string, UriAliasEntry>()
  private schemeAliases = new Map<string, { target: string; description?: string }>()

  /**
   * Register a source factory for a URI scheme.
   */
  registerSource<T>(scheme: string, factory: SourceFactory<T>): void {
    this.sources.set(scheme, factory as SourceFactory<unknown>)
  }

  /**
   * Register a target factory for a URI scheme.
   */
  registerTarget<T>(scheme: string, factory: TargetFactory<T>): void {
    this.targets.set(scheme, factory as TargetFactory<unknown>)
  }

  /**
   * Register a splitter for an entity/buffer URI scheme (e.g. `paragraphs`, `lines`, `series`).
   * The scheme is the buffer type a pipeline names in the split form
   * `.subflow('<source>', pipeline)`.
   */
  registerSplitter<O>(scheme: string, splitter: Splitter<O>): void {
    this.splitters.set(scheme, splitter as Splitter<unknown>)
  }

  /**
   * Check if a scheme has a registered splitter.
   */
  hasSplitter(scheme: string): boolean {
    return this.splitters.has(this.resolveSchemeAlias(scheme))
  }

  /**
   * Resolve the scheme named by a splitter reference (`'#paragraphs'`,
   * `'paragraphs://'` or `'paragraphs://ladder'`). Bare `'paragraphs'` is rejected.
   */
  splitterScheme(schemeOrUri: string): string {
    const shortcut = schemeOrUri.trim().startsWith('#')
    const reference = shortcut ? schemeOrUri.trim().slice(1) : schemeOrUri.trim()
    if (!shortcut && !reference.includes('://')) {
      const known = this.getSplitterSchemes()
      throw new Error(
        `Splitter reference '${schemeOrUri}' must be a buffer URI ('${schemeOrUri}://') or a ` +
          `'#${schemeOrUri}' shortcut. Known splitter schemes: ` +
          `${known.length > 0 ? known.join(', ') : '(none)'}`,
      )
    }
    return reference.includes('://')
      ? this.resolveSchemeAlias(this.parse(reference).scheme)
      : this.resolveSchemeAlias(reference)
  }

  /**
   * Resolve a splitter from a buffer URI or the `#scheme` shortcut.
   *
   * `'paragraphs://'` / `'paragraphs://ladder'` and `'#paragraphs'` resolve the same
   * registered splitter. Bare `'paragraphs'` is deliberately rejected: the URI form keeps
   * buffer/type references visibly distinct from pipeline ids and tool names.
   */
  resolveSplitter<O>(schemeOrUri: string): Splitter<O> {
    const scheme = this.splitterScheme(schemeOrUri)
    const splitter = this.splitters.get(scheme)
    if (!splitter) {
      const known = this.getSplitterSchemes()
      throw new Error(
        `No splitter registered for scheme: ${scheme}` +
          `${schemeOrUri === scheme ? '' : ` (from '${schemeOrUri}')`}. ` +
          `Known splitter schemes: ${known.length > 0 ? known.join(', ') : '(none)'}`,
      )
    }
    return splitter as Splitter<O>
  }

  /**
   * Get all registered splitter schemes.
   */
  getSplitterSchemes(): string[] {
    return Array.from(this.splitters.keys())
  }

  /**
   * Register the write side of an entity buffer. The explicit buffer Target for the
   * scheme (registered by `@mt/waypoint`) shares this writer, so `.to('chunks://ns')`
   * resets on open and appends per envelope.
   */
  registerBufferWriter(scheme: string, factory: BufferWriterFactory): void {
    this.bufferWriters.set(scheme, factory)
  }

  /** True when `scheme` has an entity buffer writer (a ladder/package rung). */
  hasBufferWriter(scheme: string): boolean {
    return this.bufferWriters.has(this.resolveSchemeAlias(scheme))
  }

  /** Resolve the namespace-scoped writer for an entity buffer scheme. */
  resolveBufferWriter(scheme: string, namespace: string): BufferWriter {
    const canonical = this.resolveSchemeAlias(scheme)
    const factory = this.bufferWriters.get(canonical)
    if (!factory) {
      throw new Error(
        `No buffer writer registered for scheme: ${canonical}. Import '@mt/waypoint' (which registers the entity buffers).`,
      )
    }
    return factory(namespace)
  }

  /** Get all registered buffer-writer schemes. */
  getBufferWriterSchemes(): string[] {
    return Array.from(this.bufferWriters.keys())
  }

  /**
   * Register a code-level `@name` waypoint alias (programmatic equivalent of an
   * mt.json `"uris"` entry). Duplicate registration with the same target is a
   * no-op; a different target is a hard error.
   */
  registerUriAlias(name: string, target: string, description?: string): UriAliasEntry {
    const alias = normalizeUriAliasName(name)
    if (!alias) {
      throw new Error(`Invalid waypoint alias '${name}' — expected a bare name like 'en' or '@en'`)
    }
    const rawTarget = typeof target === 'string' ? target.trim() : ''
    if (!rawTarget) {
      throw new Error(`Waypoint alias '@${alias}' target must be a non-empty URI string`)
    }
    if (rawTarget.startsWith(ALIAS_PREFIX)) {
      if (!normalizeUriAliasName(rawTarget)) {
        throw new Error(
          `Waypoint alias '@${alias}' target is not a valid alias reference: '${rawTarget}'`,
        )
      }
    } else {
      try {
        this.parse(rawTarget)
      } catch {
        throw new Error(`Waypoint alias '${alias}' target is not a URI: '${rawTarget}'`)
      }
    }

    const existing = this.uriAliases.get(alias)
    if (existing) {
      if (existing.target === rawTarget) return existing
      throw new Error(
        `Waypoint alias '@${alias}' already registered for '${existing.target}'; ` +
          `refusing to replace it with '${rawTarget}'`,
      )
    }
    const entry: UriAliasEntry =
      description === undefined
        ? { alias, target: rawTarget }
        : { alias, target: rawTarget, description }
    this.uriAliases.set(alias, entry)
    return entry
  }

  /** Resolve a code-registered `@name` alias to its stored target. */
  resolveUriAlias(name: string): string {
    const alias = normalizeUriAliasName(name)
    const entry = alias ? this.uriAliases.get(alias) : undefined
    if (!entry) {
      const known = this.listUriAliases().map((item) => `@${item.alias}`)
      throw new Error(
        `Unknown waypoint alias '${name}'` +
          `${known.length > 0 ? `. Known aliases: ${known.join(', ')}` : ''}`,
      )
    }
    return entry.target
  }

  /** Look up a code-registered `@name` alias entry. */
  uriAliasEntry(name: string): UriAliasEntry | undefined {
    const alias = normalizeUriAliasName(name)
    return alias ? this.uriAliases.get(alias) : undefined
  }

  /** True when a code-registered `@name` alias exists. */
  hasUriAlias(name: string): boolean {
    const alias = normalizeUriAliasName(name)
    return alias !== undefined && this.uriAliases.has(alias)
  }

  /** All code-registered `@name` aliases in insertion order. */
  listUriAliases(): UriAliasEntry[] {
    return Array.from(this.uriAliases.values())
  }

  /**
   * Register a programmatic scheme alias (`mem` → `ephemeral`). The alias shares
   * the canonical scheme's Source/Target factories and key space.
   */
  registerSchemeAlias(alias: string, canonical: string, description?: string): void {
    const aliasName = normalizeSchemeName(alias)
    const canonicalName = normalizeSchemeName(canonical)
    if (!SCHEME_NAME_PATTERN.test(aliasName)) {
      throw new Error(`Invalid scheme alias '${alias}' — expected a scheme like 'mem'`)
    }
    if (!SCHEME_NAME_PATTERN.test(canonicalName)) {
      throw new Error(
        `Invalid canonical scheme '${canonical}' — expected a scheme like 'ephemeral'`,
      )
    }
    if (aliasName === canonicalName) {
      throw new Error(`Scheme alias '${aliasName}' cannot point at itself`)
    }
    const existing = this.schemeAliases.get(aliasName)
    if (existing) {
      if (existing.target === canonicalName) return
      throw new Error(
        `Scheme alias '${aliasName}' already registered for '${existing.target}'; ` +
          `refusing to replace it with '${canonicalName}'`,
      )
    }
    if (
      this.sources.has(aliasName) ||
      this.targets.has(aliasName) ||
      this.splitters.has(aliasName) ||
      this.bufferWriters.has(aliasName)
    ) {
      throw new Error(
        `Scheme alias '${aliasName}' collides with an already registered scheme; choose another alias name`,
      )
    }

    const chain = [aliasName]
    let cursor = canonicalName
    while (true) {
      if (cursor === aliasName) {
        throw new Error(`Circular scheme alias: ${[...chain, cursor].join(' -> ')}`)
      }
      chain.push(cursor)
      const next = this.schemeAliases.get(cursor)?.target
      if (!next) break
      if (chain.length > MAX_URI_ALIAS_DEPTH) {
        throw new Error(
          `Scheme alias chain exceeds ${MAX_URI_ALIAS_DEPTH} hops: ${chain.join(' -> ')}`,
        )
      }
      cursor = next
    }

    this.schemeAliases.set(
      aliasName,
      description === undefined
        ? { target: canonicalName }
        : { target: canonicalName, description },
    )
  }

  /**
   * Resolve a scheme through the alias table to its canonical scheme.
   * Unknown schemes are returned unchanged.
   */
  resolveSchemeAlias(scheme: string): string {
    let current = normalizeSchemeName(scheme)
    const chain: string[] = []
    while (this.schemeAliases.has(current)) {
      if (chain.includes(current)) {
        throw new Error(`Circular scheme alias: ${[...chain, current].join(' -> ')}`)
      }
      if (chain.length >= MAX_URI_ALIAS_DEPTH) {
        throw new Error(
          `Scheme alias chain exceeds ${MAX_URI_ALIAS_DEPTH} hops: ${[...chain, current].join(' -> ')}`,
        )
      }
      chain.push(current)
      current = this.schemeAliases.get(current)?.target ?? current
    }
    return current
  }

  /** Direct aliases pointing at `canonical` (canonical itself excluded), in insertion order. */
  aliasesOf(canonical: string): string[] {
    const target = normalizeSchemeName(canonical)
    const aliases: string[] = []
    for (const [alias, entry] of this.schemeAliases) {
      if (entry.target === target) aliases.push(alias)
    }
    return aliases
  }

  /** All code-registered scheme aliases in insertion order. */
  listSchemeAliases(): SchemeAliasEntry[] {
    return Array.from(this.schemeAliases, ([alias, entry]) => ({ alias, target: entry.target }))
  }

  /**
   * Resolve a URI string to a Source.
   * Alias strings (starting with '@', e.g. '@en') are expanded via the
   * project's "uris" table in settings before lookup.
   */
  resolveSource<T>(uri: string, settings?: Settings): Source<T> {
    return this.resolveEndpoint(uri, this.sources, 'source', settings) as Source<T>
  }

  /**
   * Resolve a URI string to a Target.
   * Alias strings (starting with '@', e.g. '@en') are expanded via the
   * project's "uris" table in settings before lookup.
   */
  resolveTarget<T>(uri: string, settings?: Settings): Target<T> {
    return this.resolveEndpoint(uri, this.targets, 'target', settings) as Target<T>
  }

  /**
   * Expand aliases, parse the URI and look the scheme up in the given factory
   * map. Shared by {@link resolveSource} and {@link resolveTarget}.
   */
  private resolveEndpoint<T>(
    uri: string,
    factories: Map<string, (parsed: ParsedUri) => T>,
    kind: 'source' | 'target',
    settings?: Settings,
  ): T {
    const resolvedUri = this.expandAliases(uri, settings)
    const parsed = this.parse(resolvedUri)
    const scheme = this.resolveSchemeAlias(parsed.scheme)
    const factory = factories.get(scheme)
    if (!factory) {
      throw new Error(`No ${kind} registered for scheme: ${scheme} (URI: ${resolvedUri})`)
    }
    return factory(parsed)
  }

  /**
   * Read the "uris" alias table from project settings (mt.json).
   * Non-string values are ignored.
   */
  getAliases(settings: Settings | undefined): UriAliases {
    const uris = settings?.uris
    if (!uris || typeof uris !== 'object' || Array.isArray(uris)) return {}
    const aliases: UriAliases = {}
    for (const [key, value] of Object.entries(uris)) {
      if (typeof value === 'string') aliases[key] = value
    }
    return aliases
  }

  /**
   * True when a URI string is an alias reference: it starts with '@'.
   * Everything else — real URIs with a scheme — is never an alias.
   */
  isAliasCandidate(uri: string): boolean {
    return uri.startsWith(ALIAS_PREFIX) || uri.startsWith(EVENT_SHORTCUT_PREFIX)
  }

  /**
   * Expand a '@name' URI alias through the project's "uris" table (mt.json)
   * first, then through code-registered aliases (`defineWaypointAlias`).
   * Alias values may themselves be aliases (chained, up to MAX_URI_ALIAS_DEPTH).
   * Returns the input unchanged when it is not an alias candidate.
   *
   * A reserved `inner=<endpoint>` query param (slot templates, `git://` in-place mode)
   * holds a second endpoint URI; it is expanded too, so resolution sees a concrete
   * inner URI. This is the only point where project settings are available before a
   * waypoint factory runs.
   */
  expandAliases(uri: string, settings: Settings | undefined): string {
    return this.expandNestedInnerAlias(this.expandAliasChain(uri, settings), settings, 0)
  }

  /** Resolve one alias chain; the original (pre-inner-expansion) behaviour. */
  private expandAliasChain(uri: string, settings: Settings | undefined): string {
    if (!this.isAliasCandidate(uri)) return uri
    const aliases = this.getAliases(settings)
    const chain: string[] = []
    let current = uri
    while (this.isAliasCandidate(current)) {
      if (chain.includes(current)) {
        throw new Error(`Circular URI alias: ${[...chain, current].join(' → ')}`)
      }
      if (chain.length >= MAX_URI_ALIAS_DEPTH) {
        throw new Error(
          `URI alias chain exceeds ${MAX_URI_ALIAS_DEPTH} hops: ${[...chain, current].join(' → ')}`,
        )
      }
      if (current.startsWith(EVENT_SHORTCUT_PREFIX)) {
        const rest = current.slice(1)
        let qualifier = rest ? rest : ''
        if (qualifier && !qualifier.includes('=')) {
          qualifier = `only=${qualifier}`
        }
        const expanded = `events://${EVENT_DEFAULT_NAME}${qualifier ? `?${qualifier}` : ''}`
        chain.push(current)
        current = expanded
        continue
      }
      const key = current.slice(ALIAS_PREFIX.length)
      const fromSettings = aliases[key]
      const next =
        typeof fromSettings === 'string' ? fromSettings : this.uriAliases.get(key)?.target
      if (typeof next !== 'string') {
        throw new Error(
          `Unknown URI alias '${current}'${chain.length > 0 ? ` (chained from '${uri}')` : ''}. ` +
            `Define it in mt.json: "uris": { "${key}": "<scheme>://..." } ` +
            `or programmatically with defineWaypointAlias('@${key}').to('<scheme>://...').register()`,
        )
      }
      chain.push(current)
      current = next
    }
    return current
  }

  /**
   * Expand an alias stored in the reserved `inner` query param (slot templates and
   * `git://` in-place mode). Recurses through nested `inner=` params with the same
   * depth ceiling as a plain alias chain.
   */
  private expandNestedInnerAlias(
    uri: string,
    settings: Settings | undefined,
    depth: number,
  ): string {
    if (!uri.includes('inner=')) return uri
    let parsed: ParsedUri
    try {
      parsed = this.parse(uri)
    } catch {
      return uri
    }
    const inner = parsed.query.inner
    if (typeof inner !== 'string' || !this.isAliasCandidate(inner)) return uri
    if (depth >= MAX_URI_ALIAS_DEPTH) {
      throw new Error(`Nested 'inner' alias chain exceeds ${MAX_URI_ALIAS_DEPTH} hops: ${uri}`)
    }
    const expanded = this.expandNestedInnerAlias(
      this.expandAliasChain(inner, settings),
      settings,
      depth + 1,
    )
    return replaceQueryParam(uri, 'inner', encodeURIComponent(expanded))
  }

  /**
   * Parse a URI string into components.
   * Supports schemes like 'jsonl://path?key=val'.
   */
  parse(uri: string): ParsedUri {
    // Standard parsing: scheme://host/path?query#fragment
    const match = uri.match(
      /^([a-zA-Z][a-zA-Z0-9\-.]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/,
    )
    if (!match) {
      // Support scheme:path (without //)
      const simpleMatch = uri.match(/^([a-zA-Z][a-zA-Z0-9\-.]*):([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/)
      if (!simpleMatch) {
        throw new Error(`Invalid URI: ${uri}`)
      }
      return {
        scheme: simpleMatch[1] ?? '',
        host: '',
        path: simpleMatch[2] ?? '',
        query: parseQueryString(simpleMatch[3], uri),
        fragment: simpleMatch[4] ?? '',
        raw: uri,
      }
    }

    let host = match[2] ?? ''
    let path = match[3] ?? ''

    // If host is . or .. (relative path indicators), prepend to path and clear host
    if (host === '.' || host === '..') {
      path = host + path
      host = ''
    }

    return {
      scheme: match[1] ?? '',
      host,
      path,
      query: parseQueryString(match[4], uri),
      fragment: match[5] ?? '',
      raw: uri,
    }
  }

  /**
   * Check if a scheme has a registered source.
   */
  hasSource(scheme: string): boolean {
    return this.sources.has(this.resolveSchemeAlias(scheme))
  }

  /**
   * Check if a scheme has a registered target.
   */
  hasTarget(scheme: string): boolean {
    return this.targets.has(this.resolveSchemeAlias(scheme))
  }

  /**
   * Get the registered Source factory for a scheme (for via-wrapping).
   */
  getSourceFactory<T = unknown>(scheme: string): SourceFactory<T> | undefined {
    return this.sources.get(this.resolveSchemeAlias(scheme)) as SourceFactory<T> | undefined
  }

  /**
   * Get the registered Target factory for a scheme (for via-wrapping).
   */
  getTargetFactory<T = unknown>(scheme: string): TargetFactory<T> | undefined {
    return this.targets.get(this.resolveSchemeAlias(scheme)) as TargetFactory<T> | undefined
  }

  /**
   * Get all registered source schemes.
   */
  getSourceSchemes(): string[] {
    return Array.from(this.sources.keys())
  }

  /**
   * Get all registered target schemes.
   */
  getTargetSchemes(): string[] {
    return Array.from(this.targets.keys())
  }
}

/**
 * Global URI registry instance.
 */
/**
 * One registry per process, shared across duplicated `@mt/core` module instances.
 *
 * Dev servers (Nitro/Vite) can load `@mt/core` twice: the server graph and a pipeline module
 * loaded through `tsx`. Without a shared store, `@mt/waypoint` registers schemes into the other
 * copy and the Runner answers "No source registered". The symbol is process-global on purpose;
 * the class surface is identical in both copies.
 */
// constants-allow: value derived from runtime/module state
const REGISTRY_KEY = Symbol.for('mt.uriRegistry')
const shared = globalThis as typeof globalThis & { [REGISTRY_KEY]?: UriRegistry }
export const registry: UriRegistry = shared[REGISTRY_KEY] ?? new UriRegistry()
if (shared[REGISTRY_KEY] === undefined) shared[REGISTRY_KEY] = registry
