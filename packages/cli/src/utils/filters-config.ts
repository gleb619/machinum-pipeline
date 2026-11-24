// The implementation moved to `@mt/core` (packages/core/src/configured-filters.ts) so `@mt/webui`
// can register mt.json filters without importing `@mt/cli`. This shim keeps CLI imports stable.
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
