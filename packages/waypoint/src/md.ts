import { mkdirSync } from 'node:fs'
import { copyFile, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type { SourceContext, TargetContext } from '@mt/core'
import {
  BATCH_MEMBERS_VARIABLE,
  ITEM_VARIABLE,
  MD_OUTPUTS_VARIABLE,
  category,
  createExchange,
  itemOf,
  useCase,
} from '@mt/core'
import type {
  Exchange,
  ExchangeInput,
  MdOutputEntry,
  Source,
  Splitter,
  SplitterContext,
  Target,
} from '@mt/core'
import type { ParsedUri } from '@mt/core'
import { atomicWriteFile, pathExists, registry, tmpPathFor } from '@mt/core'
import {
  assertChapterKey,
  assertChapterNum,
  chapterFileName,
  seedAutoIndex,
  writeChapterFile,
} from './chapter-files.js'
import { PATH_SEPARATOR_RE } from './constants.js'
import { readFileCached } from './discovery-cache.js'
import { exchangeField } from './fields.js'
import { walkFiles } from './file-walk.js'
import { mdOutputsRejectionError } from './md-outputs.js'
import { registerWaypointPair } from './registration.js'
import { ResumableStagedWriter } from './resumable-writer.js'
import { resumeFrom } from './resume.js'
import { resolveUriInContext } from './settings.js'

/**
 * File mode stages into `<final>.tmp.<runId>`; the offsets sidecar records the byte
 * boundary after every envelope so a resume can cut staged-but-uncommitted writes.
 */
function offsetsPathFor(stagingPath: string): string {
  return `${stagingPath}.offsets.json`
}

/** Remove offset sidecars left under the output root by earlier runs. */
async function removeStaleOffsetSidecars(filePath: string): Promise<void> {
  const dir = dirname(filePath)
  const prefix = `${basename(filePath)}.tmp.`
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return
  }
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith(prefix) && entry.endsWith('.offsets.json'))
      .map((entry) => unlink(join(dir, entry)).catch(() => {})),
  )
}

interface OffsetSidecar {
  offsets: number[]
}

function parseOffsetSidecar(text: string): number[] {
  const parsed: unknown = JSON.parse(text)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as OffsetSidecar).offsets) ||
    !(parsed as OffsetSidecar).offsets.every((value) => typeof value === 'number')
  ) {
    throw new Error('invalid md target offsets sidecar: expected { offsets: number[] }')
  }
  return (parsed as OffsetSidecar).offsets
}

/**
 * Compose the final path for a `mdOutputs` variable intent.
 *
 * The target owns the root; tools only supply `subdir` (relative, `''` = root)
 * and `filename` (basename). Absolute paths and `..` escapes are rejected
 * rather than normalized — a violation is a tool bug, not something to hide.
 */
function resolveOutputPath(root: string, entry: MdOutputEntry): string {
  const subdir = entry.subdir ?? entry.dir ?? ''
  if (isAbsolute(subdir)) {
    throw new Error(
      `md:// output '${entry.name}': subdir must be relative to the target root, got '${subdir}'`,
    )
  }
  const segments = subdir.split(PATH_SEPARATOR_RE).filter((s) => s.length > 0 && s !== '.')
  if (segments.includes('..')) {
    throw new Error(
      `md:// output '${entry.name}': subdir must not escape the target root: '${subdir}'`,
    )
  }
  if (entry.filename.length === 0) {
    throw new Error(`md:// output '${entry.name}': filename must not be empty`)
  }
  if (PATH_SEPARATOR_RE.test(entry.filename) || entry.filename === '.' || entry.filename === '..') {
    throw new Error(
      `md:// output '${entry.name}': filename must be a basename, got '${entry.filename}'`,
    )
  }
  return join(root, ...segments, entry.filename)
}

async function discoverMarkdownFiles(dir: string): Promise<string[]> {
  const files = await walkFiles(dir, (entry) => {
    if (entry.isDirectory) return 'recurse'
    return entry.name.endsWith('.md') ? 'collect' : 'skip'
  })
  return files.map((file) => file.path).sort()
}

/** Values accepted by `md://...?split=<value>`. */
export const MD_SPLIT_VALUES = ['chunks', 'paragraphs', 'lines'] as const
export type MdSplitValue = (typeof MD_SPLIT_VALUES)[number]

/** Validate `?split=` at factory time; `undefined` means one envelope per file. */
function parseSplitValue(uri: ParsedUri): MdSplitValue | undefined {
  const value = uri.query.split
  if (value === undefined) return undefined
  if (!(MD_SPLIT_VALUES as readonly string[]).includes(value)) {
    throw new Error(
      `md source '${uri.raw}': unknown ?split value '${value}' ` +
        `(allowed: ${MD_SPLIT_VALUES.join(', ')})`,
    )
  }
  return value as MdSplitValue
}

/** Resolve the registered splitter for `?split=`; the check runs when the source starts. */
function resolveMdSplitter(
  uri: ParsedUri,
  split: MdSplitValue | undefined,
): Splitter<unknown> | null {
  if (!split) return null
  if (!registry.hasSplitter(split)) {
    throw new Error(
      [
        `md source '${uri.raw}': ?split=${split} requires a splitter named '${split}'. `,
        `Import '@mt/tools' (which registers it) or register one with `,
        `registry.registerSplitter('${split}', ...).`,
      ].join(''),
    )
  }
  return registry.resolveSplitter<unknown>(`#${split}`)
}

async function* readMdEnvelopes<T>(
  ctx: SourceContext,
  filePath: string,
  splitter: Splitter<unknown> | null,
): AsyncIterable<ExchangeInput<T>> {
  const stats = await stat(filePath)
  const files = stats.isFile() ? [filePath] : await discoverMarkdownFiles(filePath)
  for (const f of files) {
    const content = await readFileCached(f)
    const base = createExchange(content, { id: `md:${f}`, meta: { filePath: f } })
    if (!splitter) {
      yield base as ExchangeInput<T>
      continue
    }
    const parts = await splitter.split(base, { run: ctx.run })
    const variables = base.variables.filter(
      (v) => v.name !== ITEM_VARIABLE && v.name !== BATCH_MEMBERS_VARIABLE,
    )
    let index = 0
    for (const part of parts) {
      yield createExchange(part as T, {
        id: `${base.id}.${index++}`,
        meta: { ...base.meta, parentId: base.id },
        variables,
      })
    }
  }
}

export function createMdSource<T>(uri: ParsedUri): Source<T> {
  const split = parseSplitValue(uri)
  return {
    uri: uri.raw,
    lifestyle: 'resumable',
    async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<T>> {
      const splitter = resolveMdSplitter(uri, split)
      const filePath = resolveUriInContext(uri, 'md', ctx)
      yield* readMdEnvelopes<T>(ctx, filePath, splitter)
    },
    async *resume(ctx: SourceContext, cursor: unknown): AsyncIterable<ExchangeInput<T>> {
      const splitter = resolveMdSplitter(uri, split)
      const filePath = resolveUriInContext(uri, 'md', ctx)
      yield* resumeFrom(() => readMdEnvelopes<T>(ctx, filePath, splitter), cursor)
    },
  }
}

/**
 * Markdown Target — two modes:
 *   - file mode (`md://./out.md`): one stream accumulated to a temp file and
 *     renamed onto the final path in `close()` (atomic — never partially written)
 *   - dir mode (`md://./chapters/`): one atomic file per envelope, written as
 *     it arrives so a crash keeps every chapter finished so far
 *
 * In dir mode the URI is the output *root*: the target resolves it against the
 * project root / `waypoint.md.defaultFolder`, and every `mdOutputs` variable intent
 * lands under it (`<root>/<subdir>/<filename>`). Tools never name the root.
 *
 * `?series=true` (or `?series=1`) runs each envelope through the registered `series`
 * splitter before writing — the same split a `.subflow('series://', pipe)` side branch
 * performs, kept inline for pipelines that never leave the md target.
 *
 * `checkpoint()` returns the envelopes durably written since `open()`. File mode keeps
 * a per-envelope byte-offset sidecar next to its staging file, so resume can truncate
 * staged lines the persisted cursor has not accounted for. Dir mode seeds its
 * auto-numbering from the chapters already on disk when resuming, so replay never
 * overwrites a lower chapter.
 */
export function createMdTarget<T>(uri: ParsedUri): Target<T> {
  let staged: ResumableStagedWriter | null = null
  let autoIndex = 0
  let filePath = ''
  let isFileMode = false
  let writtenFiles = 0
  let seriesSplitter: Splitter<string> | null = null
  let committedEnvelopes = 0
  /** Envelope boundaries carried over from the persisted sidecar. */
  let baseOffsets: number[] = []
  /** Envelope boundaries produced by this session (appended to `baseOffsets`). */
  let newOffsets: number[] = []
  let sidecarPath = ''
  /** True once `close()` starts — a racing checkpoint must not rewrite the sidecar. */
  let closing = false
  /** In-flight sidecar write, so `close()` can wait for it before unlinking. */
  let sidecarWrite: Promise<void> | null = null
  /** Chapter file paths written by this session → the envelope id that wrote them. */
  const writtenChapters = new Map<string, string>()
  const seriesEnabled = uri.query.series === 'true' || uri.query.series === '1'

  async function appendFileValue(value: unknown): Promise<void> {
    if (!staged) {
      throw new Error('Target not opened. Call open() before write().')
    }
    await staged.write(`${String(value)}\n`)
  }

  /**
   * Write one envelope as `chapter<key>.md`. Series parts always take the next auto
   * index: reusing `meta.chapterNum` for every part would overwrite the same file.
   *
   * `meta` is untyped, so the key is validated before it reaches a file name:
   * `meta.chapterNum` must be a non-negative integer (a bad value throws instead of
   * being silently rewritten, and `0` survives — the fallback uses `??`, never `||`),
   * and the legacy `meta.chapter` routing key must be a number under the same rule or
   * one safe path segment. The resolved path must stay inside the target root, and two
   * envelopes may not target the same chapter file — the second throws instead of
   * overwriting the first.
   */
  async function writeChapterValue(
    env: Exchange<T>,
    value: unknown,
    autoNumber = false,
  ): Promise<void> {
    const meta = (env.meta ?? {}) as Record<string, unknown>
    let chapterKey: number | string
    if (!autoNumber && meta.chapterNum !== undefined && meta.chapterNum !== null) {
      assertChapterNum(meta.chapterNum, 'md target')
      chapterKey = meta.chapterNum
    } else if (!autoNumber && meta.chapter !== undefined && meta.chapter !== null) {
      assertChapterKey(meta.chapter, 'md target')
      chapterKey = meta.chapter
    } else {
      chapterKey = ++autoIndex
    }
    const outPath = join(filePath, chapterFileName(chapterKey))
    const rel = relative(filePath, outPath)
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`md target '${uri.raw}': output path escapes the target root: '${rel}'`)
    }
    if (writtenChapters.has(outPath)) {
      throw new Error(
        `md target '${uri.raw}': chapter '${chapterKey}' targets ${outPath}, already written by ` +
          `envelope '${writtenChapters.get(outPath)}'; duplicate chapter numbers overwrite content`,
      )
    }
    writtenChapters.set(outPath, env.id)
    await writeChapterFile(filePath, chapterKey, value)
    writtenFiles += 1
  }

  /** Book-keep one fully written envelope and, in file mode, its staging boundary. */
  function recordEnvelope(): void {
    committedEnvelopes += 1
    if (isFileMode && staged) newOffsets.push(staged.baseOffset + staged.bytesWritten)
  }

  return {
    uri: uri.raw,
    async open(ctx: TargetContext): Promise<void> {
      autoIndex = 0
      closing = false
      sidecarWrite = null
      writtenFiles = 0
      committedEnvelopes = 0
      baseOffsets = []
      newOffsets = []
      sidecarPath = ''
      writtenChapters.clear()
      seriesSplitter = null
      staged = null
      filePath = resolveUriInContext(uri, 'md', ctx)
      isFileMode = filePath.endsWith('.md')
      if (seriesEnabled) {
        if (!registry.hasSplitter('series')) {
          throw new Error(
            [
              `md target '${uri.raw}': ?series=true requires a splitter named 'series'. `,
              `Import '@mt/tools' (which registers it) or register one with `,
              `registry.registerSplitter('series', ...).`,
            ].join(''),
          )
        }
        seriesSplitter = registry.resolveSplitter<string>('#series')
      }
      // Staging alignment counts written envelopes; the source cursor can be lower after a fan-out.
      const resumeWrites = ctx.resumeWrites ?? ctx.resumeCursor
      if (!isFileMode) {
        if (resumeWrites !== undefined && resumeWrites > 0) {
          autoIndex = await seedAutoIndex(filePath)
        }
        return
      }

      sidecarPath = offsetsPathFor(tmpPathFor(filePath, ctx.run.runId))
      staged = new ResumableStagedWriter(filePath, ctx.run.runId)
      await staged.open({
        resumeCursor: resumeWrites,
        onFresh: () => removeStaleOffsetSidecars(filePath),
        restore: async (stagingPath, cursor) => {
          if (await pathExists(sidecarPath)) {
            const offsets = parseOffsetSidecar(await readFile(sidecarPath, 'utf-8'))
            if (cursor > offsets.length) {
              throw new Error(
                `md target '${uri.raw}': resume cursor ${cursor} exceeds the ` +
                  `${offsets.length} envelope(s) recorded in ${sidecarPath}`,
              )
            }
            baseOffsets = offsets.slice(0, cursor)
            return cursor === 0 ? 0 : (offsets[cursor - 1] ?? 0)
          }
          if (await pathExists(filePath)) {
            // A published file is the durable base; no per-envelope record survived.
            await copyFile(filePath, stagingPath)
            const stats = await stat(stagingPath)
            baseOffsets = new Array<number>(cursor).fill(stats.size)
            return stats.size
          }
          if (cursor === 0) {
            await writeFile(stagingPath, '')
            return 0
          }
          throw new Error(
            `md target '${uri.raw}': cannot resume at cursor ${cursor} — ` +
              `neither staged output nor an offsets sidecar exists for ${filePath}`,
          )
        },
      })
    },
    async write(env: Exchange<T>, ctx: TargetContext): Promise<void> {
      if (!filePath) {
        throw new Error('Target not opened. Call open() before write().')
      }
      const mdOutputs = exchangeField<MdOutputEntry[]>(env, MD_OUTPUTS_VARIABLE)
      if (isFileMode && mdOutputs && mdOutputs.length > 0) {
        // File mode appends `itemOf(env)` to a single file — the per-file intents have
        // nowhere to go, so honouring them is impossible: reject instead of dropping
        // their content silently.
        throw mdOutputsRejectionError('md target', uri.raw, mdOutputs, 'file-mode')
      }
      if (seriesSplitter) {
        if (!isFileMode) {
          if (mdOutputs && mdOutputs.length > 0) {
            throw mdOutputsRejectionError('md target', uri.raw, mdOutputs, 'series')
          }
        }
        const parts = await seriesSplitter.split(env, { run: ctx.run } satisfies SplitterContext)
        for (const part of parts) {
          if (isFileMode) {
            await appendFileValue(part)
          } else {
            await writeChapterValue(env, part, true)
          }
        }
        recordEnvelope()
        return
      }
      if (isFileMode) {
        await appendFileValue(itemOf(env))
        recordEnvelope()
      } else {
        if (mdOutputs && mdOutputs.length > 0) {
          const claimed = new Map<string, string>()
          for (const output of mdOutputs) {
            const outPath = resolveOutputPath(filePath, output)
            const previous = claimed.get(outPath)
            if (previous !== undefined && previous !== output.name) {
              ctx.run.logger?.warn(
                `[md] outputs '${previous}' and '${output.name}' both target ${outPath}; last write wins`,
              )
            }
            claimed.set(outPath, output.name)
            mkdirSync(dirname(outPath), { recursive: true })
            const text =
              typeof output.content === 'string' ? output.content : String(output.content)
            await atomicWriteFile(outPath, text)
            writtenFiles += 1
          }
        } else {
          await writeChapterValue(env, itemOf(env))
        }
        recordEnvelope()
      }
    },
    async checkpoint(): Promise<number> {
      // A scheduled persist can race target close: the runner clamps cursors while
      // `close()` is mid-commit. The sidecar only matters for a *resumed* run, so a
      // checkpoint arriving during close skips the write. One that started just before
      // close is tracked in `sidecarWrite`, which close awaits before unlinking —
      // otherwise the write's rename could land after the unlink and orphan the file.
      if (isFileMode && staged && sidecarPath && !closing) {
        const write = (async () => {
          await staged?.sync()
          await atomicWriteFile(
            sidecarPath,
            JSON.stringify({ offsets: [...baseOffsets, ...newOffsets] }),
          )
        })()
        sidecarWrite = write
        try {
          await write
        } finally {
          if (sidecarWrite === write) sidecarWrite = null
        }
      }
      return committedEnvelopes
    },
    async close(ctx: TargetContext): Promise<void> {
      closing = true
      if (staged) {
        await staged.close()
        staged = null
      }
      // A racing checkpoint reports its own error to the runner (the cursor is clamped);
      // close only needs to not leave the unlink racing the write.
      await sidecarWrite?.catch(() => {})
      if (isFileMode && sidecarPath) {
        await unlink(sidecarPath).catch(() => {})
      }
      if (!isFileMode && writtenFiles > 0) {
        ctx.run.logger?.info(
          `md target '${uri.raw}' wrote ${writtenFiles} file(s) under ${filePath}`,
        )
      }
    },
  }
}

registerWaypointPair({
  id: 'WT002',
  source: {
    factory: createMdSource,
    name: 'md source',
    description: 'Reads a markdown file or directory of markdown files as envelopes.',
    schemes: ['md'],
    useCase: useCase('UC082'),
    category: category(['storage']),
  },
  target: {
    factory: createMdTarget,
    name: 'md target',
    description: 'Writes markdown to a single file or one atomic chapter file per envelope.',
    schemes: ['md'],
    useCase: useCase('UC082'),
    category: category(['storage']),
  },
})
