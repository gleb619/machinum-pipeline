/**
 * `mt` — umbrella package. Root entry = core DSL, types and Runner.
 * Also registers the built-in URI schemes (jsonl, md, http, ...) and the builtin filters as a
 * side effect so that `.from('jsonl://...')` and `.subflow('filter://min-length/200')` work with
 * just `import { definePipeline } from 'mt'`.
 */
export * from '@mt/core'

import '@mt/waypoint'
import '@mt/filters'
