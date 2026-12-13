import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  tool,
  useCase,
  variableArg,
} from '@mt/core'
import { getVariable, setVariables, withItem } from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import type { Options as StringifyOptions } from 'remark-stringify'

/** Variable holding per-exchange `FormatOptions` overrides. */
export const VAR_MD_FORMAT_OPTIONS = 'mdFormatOptions'

import { WIDTH_MAX, WIDTH_MIN } from '../constants.js'
import { toolStageChain } from '../core/stage-chain.js'
import {
  DEFAULT_EXCLUDES,
  type OrderedListStyle,
  type WrapMode,
  atomicWriteFile,
  buildProcessor,
  collectMarkdownFiles,
  readMarkdownFile,
} from '../normalization/remark-processor.js'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FormatOptions {
  /** Line width in characters (clamped to 80–120). Default: 100. */
  width?: number
  /**
   * Prose wrapping mode. Default: 'preserve'.
   * - 'preserve' keeps the source line breaks (safe default, non-destructive)
   * - 'always' rewraps paragraphs to `width`, collapsing existing breaks
   * - 'never' joins each paragraph onto a single line
   */
  wrapMode?: WrapMode
  /** Ordered list numbering style. Default: 'ascending'. */
  orderedList?: OrderedListStyle
  /** Glob/directory patterns to exclude. Default: ['node_modules', '.git', 'dist', 'build']. */
  excludes?: string[]
}

export interface FormatResult {
  /** The formatted markdown string. */
  formatted: string
  /** Whether the input was already formatted. */
  alreadyFormatted: boolean
}

export interface FormattedFile extends FormatResult {
  /** Source path the content came from. */
  path: string
  /** True when the file was rewritten (write=true and content changed). */
  written: boolean
}

export interface MdFormatterInput {
  text: string
  options?: FormatOptions
}

export interface MdFormatterOutput {
  text: string
  formatted: boolean
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

// constants-allow: typed with a module-local type
const DEFAULT_OPTIONS: Required<FormatOptions> = {
  width: 100,
  wrapMode: 'preserve',
  orderedList: 'ascending',
  excludes: [...DEFAULT_EXCLUDES],
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clampWidth(w: number): number {
  if (w < WIDTH_MIN) return WIDTH_MIN
  if (w > WIDTH_MAX) return WIDTH_MAX
  return Math.round(w)
}

function resolveOptions(opts?: FormatOptions): Required<FormatOptions> {
  return {
    ...DEFAULT_OPTIONS,
    ...opts,
    width: clampWidth(opts?.width ?? DEFAULT_OPTIONS.width),
    excludes: opts?.excludes ?? [...DEFAULT_EXCLUDES],
  }
}

function buildStringifyOptions(options: Required<FormatOptions>): StringifyOptions {
  return {
    bulletOrdered: options.orderedList === 'one' ? ')' : '.',
    incrementListMarker: true,
  }
}

// ---------------------------------------------------------------------------
// Public formatting API
// ---------------------------------------------------------------------------

/**
 * Format a markdown string using remark (GFM + frontmatter aware).
 * Idempotent: formatting an already-formatted string returns it unchanged.
 */
export async function formatString(input: string, options?: FormatOptions): Promise<FormatResult> {
  const resolved = resolveOptions(options)
  const processor = buildProcessor(buildStringifyOptions(resolved), {
    width: resolved.width,
    mode: resolved.wrapMode,
  })

  const result = await processor.process(input)
  const formatted = String(result)

  return { formatted, alreadyFormatted: formatted === input }
}

/**
 * Format markdown files on disk. Directories are walked, `excludes` are skipped.
 * With `write=true` changed files are rewritten atomically (temp + rename);
 * unchanged files are left untouched.
 */
export async function formatMarkdown(
  paths: string | string[],
  options?: FormatOptions,
  write = false,
): Promise<FormattedFile[]> {
  const resolved = resolveOptions(options)
  const files = await collectMarkdownFiles(paths, resolved.excludes)

  const results: FormattedFile[] = []
  for (const path of files) {
    const input = await readMarkdownFile(path)
    const { formatted, alreadyFormatted } = await formatString(input, options)
    const willWrite = write && !alreadyFormatted
    if (willWrite) await atomicWriteFile(path, formatted)
    results.push({ path, formatted, alreadyFormatted, written: willWrite })
  }

  return results
}

// ---------------------------------------------------------------------------
// Pipeline tool
// ---------------------------------------------------------------------------

/**
 * `md-formatter` chain input: the envelope plus the option defaults of the tool instance
 * (`mdFormatterTool(defaults)`), so one module-level chain serves every instance.
 */
type MdFormatInput = { env: Exchange<string>; defaults?: FormatOptions }
/** Stage payload after `options`: tool defaults merged with the per-envelope overrides. */
type MdFormatPlan = MdFormatInput & { opts: FormatOptions }
/** After `format`: the remark result for the input item. */
type MdFormatDone = MdFormatPlan & { result: FormatResult }

/** Stage: resolve the effective options (defaults < `mdFormatOptions` variable). */
const mdFormatOptionsStage = defineStage(
  'options',
  (s: MdFormatInput): MdFormatPlan => ({
    ...s,
    opts: { ...s.defaults, ...getVariable<FormatOptions>(s.env, VAR_MD_FORMAT_OPTIONS) },
  }),
)

/** Stage: run remark over the item. */
const mdFormatStage = defineStage(
  'format',
  async (s: MdFormatPlan): Promise<MdFormatDone> => ({
    ...s,
    result: await formatString(itemOf(s.env), s.opts),
  }),
)

/** Stage: formatted item plus the `mdFormatted` / `mdAlreadyFormatted` marker variables. */
const mdFormatRecordStage = defineStage('record', (s: MdFormatDone) =>
  setVariables(withItem(s.env, s.result.formatted), {
    mdFormatted: true,
    mdAlreadyFormatted: s.result.alreadyFormatted,
  }),
)

/**
 * `md-formatter` stages: `options` → `format` → `record`. The `format` stage is where a slow
 * remark run shows up in a metric; the fallback stays in `invoke` so a failed format keeps the
 * original item instead of failing the exchange.
 */
function makeMdFormatter(defaults?: FormatOptions) {
  return defineTool<string, string>({
    name: 'md-formatter',
    version: '1.0.0',
    description:
      'Reformats markdown with configurable line width and wrapping. Uses remark (GFM + frontmatter aware).',

    args: [
      itemArg({ type: 'string', description: 'markdown text to reformat' }),
      variableArg({
        name: VAR_MD_FORMAT_OPTIONS,
        type: 'object',
        description: 'per-envelope `{ width?, wrapMode?, orderedList?, excludes? }` overrides',
      }),
      variableArg({
        name: 'mdFormatted',
        type: 'boolean',
        direction: 'out',
        description: 'written: true when formatting succeeded',
      }),
      variableArg({
        name: 'mdAlreadyFormatted',
        type: 'boolean',
        direction: 'out',
        description: 'written: true when the input was already formatted',
      }),
      variableArg({
        name: 'mdFormatError',
        type: 'string',
        direction: 'out',
        description: 'written: error message when formatting failed and the item was kept',
      }),
    ],

    annotations: [
      tool('TL218', {
        name: 'md-formatter',
        description: 'Reformats markdown with configurable width and wrapping.',
        refs: ['UC058'],
      }),
      useCase('UC058'),
      category(['formatter']),
    ],
    async invoke(env, ctx) {
      try {
        const chain = toolStageChain<MdFormatInput, Exchange<string>, ToolContext>(
          'md-formatter',
          ctx,
          env.id,
          mdFormatOptionsStage,
          mdFormatStage,
          mdFormatRecordStage,
        )
        return await chain({ env, defaults }, ctx)
      } catch (err) {
        return setVariables(withItem(env, itemOf(env)), {
          mdFormatted: false,
          mdFormatError: err instanceof Error ? err.message : String(err),
        })
      }
    },
  })
}

/** Markdown formatter tool with no option defaults (options come from the `mdFormatOptions` variable). */
export const mdFormatter = makeMdFormatter()

/** Markdown formatter tool pre-seeded with default options. */
export function mdFormatterTool(defaults?: FormatOptions) {
  return makeMdFormatter(defaults)
}
