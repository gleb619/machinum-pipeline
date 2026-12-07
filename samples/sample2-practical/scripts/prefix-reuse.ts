#!/usr/bin/env tsx
/**
 * Measures the reusable prompt prefix of the chapter body translator.
 *
 * Anthropic's prompt cache reuses the longest identical prefix of a request. The chapter body
 * translator sends one request per block of lines: the summary, entity, vocabulary and
 * prior-terms blocks are chapter-constant, but the glossary block lists the terms of the
 * current block, so it changes on every request. The glossary block therefore has to sit
 * behind the chapter-constant blocks, otherwise every request recomputes them.
 *
 *   tsx scripts/prefix-reuse.ts 3 7 18 --min-prefix 800
 *
 * The script builds the first four 4-line block prompts of every chapter (the prompts the
 * translator sends), measures the longest common prefix of those prompts and fails when the
 * reusable prefix is shorter than `--min-prefix` tokens (default 800) or covers less than
 * `--min-ratio` of the prompt (default 0.70).
 */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CONTEXT_SLOTS,
  type Glossary,
  type ToolContext,
  buildTranslationPrompt,
  countTextTokens,
  loadGlossaryOrEmpty,
  resolveContextSlots,
  resolveSlotsTokenBudget,
  resolveTranslateBodyConfig,
  tagTerms,
} from '@mt/tools'

/** Lines per block request. */
const BLOCK_LINES = 4
/** Block requests per chapter. */
const BLOCKS = 4
/** Default floor of the reusable prefix, in tokens. */
const DEFAULT_MIN_PREFIX = 800
/** Default floor of the reusable share of the prompt. */
const DEFAULT_MIN_RATIO = 0.7

const sampleDir = resolve(fileURLToPath(import.meta.url), '../..')
const chaptersDir = join(sampleDir, 'chapters')

interface Options {
  chapters: number[]
  minPrefix: number
  minRatio: number
}

function parseArgs(argv: readonly string[]): Options {
  const chapters: number[] = []
  let minPrefix = DEFAULT_MIN_PREFIX
  let minRatio = DEFAULT_MIN_RATIO
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    const [flag, inline] = arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined]
    const value = (): string => {
      if (inline !== undefined) return inline
      const next = argv[++i]
      if (next === undefined) throw new Error(`${flag} needs a value`)
      return next
    }
    if (flag === '--min-prefix') minPrefix = Number(value())
    else if (flag === '--min-ratio') minRatio = Number(value())
    else if (arg.startsWith('-')) throw new Error(`unknown flag: ${arg}`)
    else chapters.push(Number(arg))
  }
  if (chapters.length === 0) throw new Error('no chapter number given')
  return { chapters, minPrefix, minRatio }
}

/** Settings of the sample (`mt.json` plus the local override), the way the engine reads them. */
function readSampleSettings(): Record<string, unknown> {
  const settings: Record<string, unknown> = {}
  for (const file of ['mt.json', 'mt.local.json']) {
    let raw: string
    try {
      raw = readFileSync(join(sampleDir, file), 'utf-8')
    } catch {
      continue
    }
    const parsed = JSON.parse(raw) as { settings?: Record<string, unknown> }
    Object.assign(settings, parsed.settings ?? {})
  }
  return settings
}

/** The tool context the slot loaders and the budget resolution need. */
function sampleCtx(settings: Record<string, unknown>): ToolContext {
  return {
    run: {
      global: { settings },
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    },
  } as unknown as ToolContext
}

/** Body lines of a chapter: no blank lines, no fenced code, no heading (as the translator sees them). */
function bodyLines(text: string): string[] {
  const lines: string[] = []
  let fence = false
  let headingDone = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence
      continue
    }
    if (fence || line.trim() === '') continue
    if (!headingDone && /^#\s+/.test(line)) {
      headingDone = true
      continue
    }
    lines.push(line)
  }
  return lines
}

/** Longest prefix every text shares. */
function commonPrefix(texts: readonly string[]): string {
  if (texts.length === 0) return ''
  let prefix = texts[0] as string
  for (const text of texts.slice(1)) {
    let i = 0
    while (i < prefix.length && i < text.length && prefix[i] === text[i]) i++
    prefix = prefix.slice(0, i)
  }
  return prefix
}

interface ChapterResult {
  chapter: number
  blocks: number
  stablePrefixTokens: number
  systemTokens: number
  ratio: number
}

async function measure(
  chapter: number,
  ctx: ToolContext,
  budgetTokens: number,
  terms: boolean,
): Promise<ChapterResult> {
  const text = await readFile(join(chaptersDir, 'prepared', `chapter${chapter}.md`), 'utf-8')
  const glossary: Glossary = await loadGlossaryOrEmpty(chaptersDir)
  const tagged = tagTerms(text, glossary)
  const slots = await resolveContextSlots({
    specs: DEFAULT_CONTEXT_SLOTS.filter((spec) => spec.name !== 'glossary'),
    selected: new Set(DEFAULT_CONTEXT_SLOTS.map((spec) => spec.name)),
    chaptersDir,
    chapter,
    ctx,
    budgetTokens,
  })
  const blockOf = (name: string): string => slots.find((slot) => slot.name === name)?.text ?? ''
  const blocks: string[] = []
  const lines = bodyLines(tagged)
  for (let i = 0; i < lines.length && blocks.length < BLOCKS; i += BLOCK_LINES) {
    blocks.push(lines.slice(i, i + BLOCK_LINES).join('\n'))
  }
  const systems = blocks.map(
    (block) =>
      buildTranslationPrompt({
        text: block,
        glossary,
        summary: blockOf('summary'),
        entities: blockOf('ner'),
        vocabulary: blockOf('vocab'),
        priorTerms: blockOf('priorTerms'),
        mode: 'xml',
        chapter,
        terms,
      }).systemPrompt,
  )
  const stablePrefixTokens = countTextTokens(commonPrefix(systems))
  const systemTokens =
    systems.reduce((sum, system) => sum + countTextTokens(system), 0) / systems.length
  return {
    chapter,
    blocks: systems.length,
    stablePrefixTokens,
    systemTokens,
    ratio: stablePrefixTokens / systemTokens,
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const ctx = sampleCtx(readSampleSettings())
  const cfg = resolveTranslateBodyConfig(ctx, { blockLines: BLOCK_LINES })
  const terms = cfg.terms ?? !(cfg.blockLines > 1)
  const budgetTokens = resolveSlotsTokenBudget(ctx)
  process.stdout.write(
    `blockLines=${cfg.blockLines} blocks=${BLOCKS} terms=${terms ? 'on' : 'off'} slotsBudget=${budgetTokens}\n`,
  )
  let failed = false
  for (const chapter of options.chapters) {
    const result = await measure(chapter, ctx, budgetTokens, terms)
    const belowPrefix = result.stablePrefixTokens < options.minPrefix
    const belowRatio = result.ratio < options.minRatio
    process.stdout.write(
      `chapter=${result.chapter} blocks=${result.blocks} stablePrefixTokens=${result.stablePrefixTokens} ` +
        `systemTokens=${Math.round(result.systemTokens)} ratio=${result.ratio.toFixed(3)}` +
        `${belowPrefix ? ' FAIL(prefix)' : ''}${belowRatio ? ' FAIL(ratio)' : ''}\n`,
    )
    if (belowPrefix || belowRatio) failed = true
  }
  process.exit(failed ? 1 : 0)
}

main().catch((error: unknown) => {
  process.stderr.write(`prefix-reuse: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
