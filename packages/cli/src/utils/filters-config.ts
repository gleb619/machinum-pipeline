// The implementation moved to `@mt/core` (packages/core/src/configured-filters.ts) so `@mt/webui`
// can register mt.json filters without importing `@mt/cli`. This shim keeps CLI imports stable.
//
// Side-effect import: `registerConfiguredFilters()` resolves a `kind: "builtin"` binding against
// the process-wide registry, so the builtin set must be installed before mt.json is read. Core
// cannot import `@mt/filters` (layering), the CLI wires the package in here.
import '@mt/filters'

export {
  parseFiltersConfig,
  registerConfiguredFilters,
  resetConfiguredFilterCache,
} from '@mt/core'
export type {
  ConfiguredBuiltinFilter,
  ConfiguredFilter,
  ConfiguredModuleFilter,
} from '@mt/core'
