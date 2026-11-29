import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEBUG_DIR } from '../../constants.js'

/** Root of the `MT_TRANSLATE_DEBUG=1` dumps (block prompt, raw reply, parsed candidates). */

let debugSeq = 0

/**
 * Writes one debugging artefact to `/tmp/mt-translate-debug/<chapter>/<seq>-<name>.txt`.
 * `MT_TRANSLATE_DEBUG=1` only; never throws (a failed dump must not fail a translation).
 */
export function debugDump(chapter: number | undefined, name: string, text: string): void {
  if (process.env.MT_TRANSLATE_DEBUG !== '1') return
  try {
    const dir = join(DEBUG_DIR, String(chapter ?? 0))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${String(++debugSeq).padStart(3, '0')}-${name}.txt`), text)
  } catch {
    // diagnostics only
  }
}
