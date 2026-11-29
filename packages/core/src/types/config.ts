import type { LifecycleScripts, RemoteSyncMode } from '../config.js'
import type { Settings } from './settings.js'

/** `filters.<name>` for a `kind: 'builtin'` entry. */
export interface ConfiguredBuiltinFilter {
  readonly kind: 'builtin'
  /** Registry name of the filter this binding points at. */
  readonly use: string
  /** Optional catalogue description for the binding. */
  readonly describe?: string
  /** Declared params, merged over the target filter's defaults. */
  readonly params: Readonly<Record<string, unknown>>
}

/** `filters.<name>` for a `kind: 'module'` entry. */
export interface ConfiguredModuleFilter {
  readonly kind: 'module'
  /** Project-(mt.json-)relative `.ts`/`.js` path. */
  readonly from: string
  /** Optional catalogue description; overrides the module export's own. */
  readonly describe?: string
}

export type ConfiguredFilter = ConfiguredBuiltinFilter | ConfiguredModuleFilter
/**
 * mt.json project configuration shape.
 */
export interface MtConfig {
  /**
   * Extra config files deep-merged over this one, in order (later wins, so a gitignored
   * `mt.local.json` overrides the committed values). Paths are relative to the importing file;
   * a missing file is skipped, a malformed one throws. Objects merge key by key, everything
   * else (arrays, scalars) is replaced.
   */
  imports?: string[]
  project: {
    name: string
  }
  book?: {
    name?: string
    author?: string
    year?: number
  }
  storage?: {
    root?: string
  }
  secrets?: {
    envFile?: string
  }
  router?: {
    port?: number
  }
  serve?: {
    /** Secret reference (`env:NAME`, `vlt:`, `keepass:`, `secrets:`) for the admin API bearer token. */
    tokenRef?: string
  }
  remote?: RemoteConfig
  model?: {
    default?: string
  }
  defaults?: {
    retry?: {
      max?: number
      backoffMs?: number
      strategy?: 'fixed' | 'linear' | 'exp'
      maxBackoffMs?: number
    }
    onError?: 'fail-run' | 'skip-item' | 'dead-letter'
    concurrency?: number
  }
  settings?: Settings
  /** Metrics exporter bus settings (`sinks` names resolved against registered factories). */
  metrics?: {
    sinks?: string[]
  }
  /** Named URI aliases (e.g. `{ "en": "md://./chapters/en" }`), surfaced as `settings.uris` */
  uris?: Record<string, string>
  /** Project metadata: `slot` names the default slot for template holes (default `'main'`). */
  meta?: MetaConfig
  /**
   * Project-scoped `filter://` declarations, resolved into `GlobalContext.filters`
   * at load time and never written into the process-wide code registry.
   */
  filters?: Record<string, ConfiguredFilter>
  /**
   * Slot templates applied to matching pipelines by `loadRunnable()`.
   * Declaration order is outermost-first; a string is shorthand for `{ from }`.
   */
  slots?: Record<string, string | SlotBindingConfig>
  pipelines?: string[]
  /** Lifecycle hook pipeline modules (see {@link LifecycleScripts}). */
  scripts?: LifecycleScripts
}

/** `mt.json -> meta`. */
export interface MetaConfig {
  /** Default slot name for host endpoints and template holes without `?slot=` (default `'main'`). */
  slot?: string
}

/** `mt.json -> slots.<name>` object form. */
export interface SlotBindingConfig {
  /** Project-(mt.json-)relative `.ts`/`.js` template module. */
  from: string
  /** Pipeline-id globs the template applies to (default `["*"]`). */
  pipelines?: string[]
  /** Pipeline-id globs to leave plain (takes precedence over `pipelines`). */
  exclude?: string[]
  /** `false` skips the binding without removing it (default `true`). */
  enabled?: boolean
}

/** `mt.json -> remote`: default sync peer for `mt remote sync` and future remote runs. */
export interface RemoteConfig {
  url?: string
  /** `env:NAME`, `vlt:`, `keepass:` or `secrets:` reference to the bearer token. */
  tokenRef?: string
  /** Stable mirror id; defaults to `<project-slug>-<root-hash8>`. */
  projectId?: string
  sync?: RemoteSyncConfig
}

/** `mt.json -> remote.sync` scope and transfer limits. */
export interface RemoteSyncConfig {
  /** Extra/override globs for the files a push sends. */
  include?: string[]
  /** Globs removed from the synced set (hard secret exclusions always win). */
  exclude?: string[]
  /** Per-file cap enforced by the server (default 20 MB). */
  maxFileBytes?: number
  /** `http` is implemented; `git` is reserved and rejected by the CLI. */
  mode?: RemoteSyncMode
}
