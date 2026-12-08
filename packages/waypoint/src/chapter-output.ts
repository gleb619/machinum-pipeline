import { mkdirSync } from 'node:fs'
import { readdir, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import type { TargetContext } from '@mt/core'
import type { Exchange, MdOutputEntry, Target } from '@mt/core'
import type { ParsedUri } from '@mt/core'
import { MD_OUTPUTS_VARIABLE, atomicWriteFile, category, itemOf, useCase } from '@mt/core'
import {
  assertChapterNum,
  chapterFileName,
  chapterNumFromFileName,
  discoverChapterFiles,
} from './chapter-files.js'
import { LANG_SEGMENT_RE } from './constants.js'
import { exchangeField } from './fields.js'
import { mdOutputsRejectionError } from './md-outputs.js'
import { registerWaypointPair } from './registration.js'
import { resolveUriInContext } from './settings.js'

/**
 * Chapter Output Target — writes chapters to chapters/{lang}/chapter{N}.md.
 *
 * URI scheme: chapter://<base-dir>
 * Example: chapter://./chapters
 *
 * Envelope meta:
 *   - lang: language code (e.g. 'ru', 'en'); used as subdirectory
 *   - chapterNum: chapter number; used to generate chapter{N}.md filename
 *
 * Output path: <base-dir>/<lang>/chapter<num>.md
 * If lang is not provided, writes directly to <base-dir>/chapter<num>.md
 *
 * `?prune=true` (or `?prune=1`) deletes the `chapter<N>.md` files already under the target
 * root (and one level of `<lang>/` subdirectories) when the target opens on a fresh run.
 * A narrower selection such as `MT_ONLY_CHAPTERS=3` then cannot leave stale chapters behind
 * from an earlier full run. Resume never prunes: replay continues above what is on disk.
 *
 * Path-safety contract (shared with md.ts dir mode T207): `meta` arrives uncast from
 * sources/LLMs/flatMaps, so both keys are validated before any mkdir —
 * violations throw a descriptive error naming the key, never silently
 * rewritten:
 *   - lang must be a single safe path segment: /^[\p{L}\p{N}_-]+$/u
 *     (no separators, no '..', so it cannot escape <base-dir>)
 *   - chapterNum (or legacy chapter) must be a non-negative integer,
 *     resolved with `??` so 0 is kept rather than replaced by the auto
 *     number; the auto-increment fallback is always safe (`assertChapterNum`
 *     in chapter-files.ts)
 * The final path is additionally asserted inside <base-dir> (no '..'
 * prefix) as defence in depth.
 *
 * Each chapter file is written atomically (temp → rename), so a crash never
 * leaves a half-written chapter behind.
 *
 * Template: chapters/{lang}/chapter{num}.md
 */

function assertSafeLang(lang: unknown): asserts lang is string | undefined {
  if (lang === undefined || lang === null || lang === '') return
  if (typeof lang !== 'string' || !LANG_SEGMENT_RE.test(lang)) {
    throw new Error(
      `chapter-output target: meta.lang must be a single safe path segment (letters, digits, '_' or '-'), got ${JSON.stringify(lang)}`,
    )
  }
}

/**
 * Delete every `chapter<N>.md` under `root` and one level of language subdirectories.
 * A missing root is not an error — `open()` creates it right after. Only chapter files are
 * touched, so sibling documents (schema, summaries) survive.
 */
async function pruneChapterFiles(root: string): Promise<number> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  let removed = 0
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      const nested = await readdir(path, { withFileTypes: true }).catch(() => [])
      for (const child of nested) {
        if (!child.isFile() || chapterNumFromFileName(child.name) === undefined) continue
        await unlink(join(path, child.name))
        removed += 1
      }
      continue
    }
    if (!entry.isFile() || chapterNumFromFileName(entry.name) === undefined) continue
    await unlink(path)
    removed += 1
  }
  return removed
}

export function createChapterOutputTarget<T>(uri: ParsedUri): Target<T> {
  let chapterIndex = 0
  let baseDir = ''
  let committedEnvelopes = 0
  const pruneEnabled = uri.query.prune === 'true' || uri.query.prune === '1'

  return {
    uri: uri.raw,
    async open(ctx: TargetContext): Promise<void> {
      chapterIndex = 0
      committedEnvelopes = 0
      baseDir = resolveUriInContext(uri, 'chapter-output', ctx)
      mkdirSync(baseDir, { recursive: true })
      // Fresh run only: a resume replays above what is already on disk and must keep it.
      if (pruneEnabled && ctx.resumeCursor === undefined) {
        const pruned = await pruneChapterFiles(baseDir)
        if (pruned > 0) {
          ctx.run.logger?.info('chapter target pruned stale chapters', { dir: baseDir, pruned })
        }
      }
      // Resume replay must continue numbering above what is already on disk. The write count is
      // the chapter count; the source cursor can be lower after a fan-out.
      const resumeWrites = ctx.resumeWrites ?? ctx.resumeCursor
      if (resumeWrites !== undefined && resumeWrites > 0) {
        const existing = await discoverChapterFiles(baseDir)
        chapterIndex = existing.reduce((max, file) => Math.max(max, file.chapterNum), 0)
      }
    },
    async write(env: Exchange<T>, _ctx: TargetContext): Promise<void> {
      const mdOutputs = exchangeField<MdOutputEntry[]>(env, MD_OUTPUTS_VARIABLE)
      if (mdOutputs && mdOutputs.length > 0) {
        // This target writes `itemOf(env)` as one chapter file per envelope — the
        // per-file intents have nowhere to go, so reject instead of dropping their
        // content silently.
        throw mdOutputsRejectionError('chapter-output target', uri.raw, mdOutputs, 'unsupported')
      }
      const meta = (env.meta || {}) as Record<string, unknown>
      assertSafeLang(meta.lang)
      const lang = meta.lang as string | undefined
      const explicitNum = meta.chapterNum ?? meta.chapter
      const chapterNum =
        explicitNum === undefined || explicitNum === null ? ++chapterIndex : (explicitNum as number)
      assertChapterNum(chapterNum, 'chapter-output target')

      const filename = chapterFileName(chapterNum)

      let dir = baseDir
      if (lang) {
        dir = join(baseDir, lang)
      }
      mkdirSync(dir, { recursive: true })

      const filePath = join(dir, filename)
      const rel = relative(baseDir, filePath)
      if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`chapter-output target: output path escapes the target root: '${rel}'`)
      }
      const text = String(itemOf(env))
      // Atomic: a crash mid-write leaves the previous chapter intact, never a truncated one.
      await atomicWriteFile(filePath, text)
      committedEnvelopes += 1
    },
    async checkpoint(): Promise<number> {
      return committedEnvelopes
    },
    async close(_ctx: TargetContext): Promise<void> {
      // Nothing to close — each write creates its own file
    },
  }
}

registerWaypointPair({
  id: 'WT004',
  target: {
    factory: createChapterOutputTarget,
    name: 'chapter-output target',
    description:
      'Writes chapters to <base-dir>/<lang>/chapter<N>.md files atomically; `?prune=true` removes stale chapter files on a fresh run (never on resume).',
    schemes: ['chapter'],
    useCase: useCase('UC059'),
    category: category(['storage']),
  },
})
