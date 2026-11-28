/**
 * `mt` — umbrella package. Root entry = core DSL, types and Runner.
 * Also registers the built-in URI schemes (jsonl, md, http, ...), the builtin filters and the
 * optional vault secret backends (`vlt:` / `keepass:`) as a side effect, so that
 * `.from('jsonl://...')`, `.subflow('filter://min-length/200')` and a vault holding
 * `"apiKey": "vlt:openrouter_main"` work with just `import { definePipeline } from 'mt'`.
 */
export * from '@mt/core'

import '@mt/waypoint'
import '@mt/filters'
import '@mt/plugins'
