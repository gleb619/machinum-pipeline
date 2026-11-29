import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  metaArg,
  setVariable,
  tool,
  useCase,
  variableArg,
  withItem,
  wrap,
} from '@mt/core'
import type { Annotation, Envelope, Tool, ToolContext } from '@mt/core'

import { loadBundledPrompt } from '../core/bundled-prompts.js'
import {
  type ChunkBudget,
  DEFAULT_OUTPUT_RESERVE,
  type SemanticUnit,
  estimateOverhead,
  groupItemsToBudget,
  processChunks,
  resolveChunkBudget,
  toChunkRecord,
} from '../core/chunk-processor.js'
import { renderPrompt } from '../normalization/schema/doc.js'
import { attemptMeta, resolveLlmOptions, runPromptWithRetry } from '../normalization/schema/llm.js'
import type {
  LlmAttemptMeta,
  PromptRetryResult,
  PromptValidation,
  SchemaDocLlmOptions,
} from '../normalization/schema/llm.js'
import { countTextTokens } from '../normalization/token-counter.js'
import { resolveTunedNum } from '../resolve-constants.js'
import type { ResultBlock } from './proofread-blocks.js'
import {
  buildResultsXml,
  escapeProperties,
  escapeXml,
  parseProofreadAnswer,
  parsePropertiesBlock,
  parseResultBlocks,
  proofreadParagraphs,
  toResultMap,
  wrapResults,
} from './proofread-blocks.js'

// ---------------------------------------------------------------------------
// Bundled prompts
// ---------------------------------------------------------------------------

export const PROOFREAD_SYSTEM_PROMPT = loadBundledPrompt('proofread.system')
export const PROOFREAD_USER_PROMPT = loadBundledPrompt('proofread.user')
export const PROOFREAD_PROPERTIES_SYSTEM_PROMPT = loadBundledPrompt('proofread.properties.system')
export const PROOFREAD_PROPERTIES_USER_PROMPT = loadBundledPrompt('proofread.properties.user')

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProofreadOptions extends SchemaDocLlmOptions {
  /** Source language. Default: `'en'`. */
  language?: string
}

export interface ProofreadXmlOptions extends SchemaDocLlmOptions {
  /** Source language. Default: `'en'`. */
  language?: string
}

/** LLM diagnostics plus the raw proofread XML. */
export interface ProofreadMeta extends LlmAttemptMeta {
  /** The raw XML response from the LLM. */
  proofreadXml?: string
}

export type ProofreadChunkMode = 'shrink' | 'chunk' | 'auto'

export interface ProofreadChunkOptions {
  chunkMode?: ProofreadChunkMode
  outputReserve?: number
  reserve?: number
  splitUnit?: SemanticUnit
  chunkConcurrency?: number
}

/** The annotation block shared by the three proofreading tools. */
function proofreadAnnotations(id: string, name: string, description: string): Annotation[] {
  return [
    tool(id, { name, description, refs: ['UC058'] }),
    useCase('UC058'),
    category(['validator', 'llm']),
  ]
}

// ---------------------------------------------------------------------------
// Variant description
// ---------------------------------------------------------------------------

/**
 * One proofreading flavour: how the input is split, what is sent to the model, how the answer
 * is parsed back and how the output item is rebuilt. The three proofreading tools are three
 * flavours of the same flow.
 */
interface ProofreadVariant {
  name: string
  version: string
  description: string
  annotations: readonly Annotation[]
  /** Default system prompt. */
  system: string
  /** Default user prompt. */
  user: string
  /** Prefix of the per-envelope prompt overrides (`<key>Prompt` / `<key>SystemPrompt`). */
  optionKey: string
  /** Splits the tool input into ordered blocks and builds the model payload. */
  prepare: (input: string) => { blocks: ResultBlock[]; payload: string }
  /** Parses the model answer into ordered blocks. */
  parseAnswer: (content: string) => ResultBlock[]
  /** Rebuilds the output item from the single-call answer or the merged chunk answers. */
  wrap: (blocks: readonly ResultBlock[], run: ProofreadRun) => string
  /** Splits the input into per-call payloads under the budget. Absent = no chunk modes. */
  group?: (blocks: readonly ResultBlock[], budget: ChunkBudget) => string[]
  /** Variable the chunk metadata is published under. */
  chunksVariable?: string
  /** Meta key of the diagnostics. */
  metaKey: 'proofread' | 'proofreadXml' | 'proofreadProperties'
}

/** What one proofreading pass produced. */
interface ProofreadRun {
  answer: string
  merged?: Map<number, string>
}

/** Everything one proofreading pass needs besides its payload and expected ids. */
interface ProofreadCall {
  variant: ProofreadVariant
  options: ProofreadOptions & ProofreadChunkOptions
  env: Envelope<string>
  ctx: ToolContext
}

// ---------------------------------------------------------------------------
// Shared LLM proofreader and chunk budget
// ---------------------------------------------------------------------------

/** Rejects an answer that misses an id or carries an empty value for it. */
function validateProofreadBlocks(
  content: string,
  expectedIds: readonly number[],
  parse: (content: string) => ResultBlock[],
): PromptValidation<Map<number, string>> {
  const map = toResultMap(parse(content))
  const missing = expectedIds.filter((id) => !map.has(id))
  if (missing.length > 0) {
    return { ok: false, reason: `missing proofread for ids ${missing.join(', ')}` }
  }
  const empty = expectedIds.filter((id) => (map.get(id) ?? '').trim() === '')
  if (empty.length > 0) {
    return { ok: false, reason: `empty proofread for ids ${empty.join(', ')}` }
  }
  return { ok: true, value: map }
}

/**
 * Sends one payload to the model and re-prompts until the answer carries every expected id.
 * Never throws: when the guard is exhausted the parseable part is kept, otherwise the input
 * payload is echoed back.
 */
async function runProofread(
  payload: string,
  expectedIds: readonly number[],
  call: ProofreadCall,
): Promise<{ content: string; meta: ProofreadMeta }> {
  const { variant, options, env, ctx } = call
  const language = options.language ?? 'en'
  const resolved = resolveLlmOptions(
    { systemPrompt: variant.system, userPrompt: variant.user, ...options },
    env,
    variant.optionKey,
  )

  const outcome = await runPromptWithRetry<Map<number, string>>(ctx, {
    ...resolved,
    systemPrompt: renderPrompt(resolved.systemPrompt ?? variant.system, { language }),
    userPrompt: renderPrompt(resolved.userPrompt ?? variant.user, { text: payload }),
    validate: (content) => validateProofreadBlocks(content, expectedIds, variant.parseAnswer),
  })

  const meta: ProofreadMeta = {
    ...attemptMeta([outcome as PromptRetryResult<unknown>]),
    proofreadXml: outcome.content,
  }

  // Loop guard exhausted: keep whatever is parseable, otherwise echo the input payload.
  const parsed = validateProofreadBlocks(outcome.content, expectedIds, variant.parseAnswer)
  const content =
    outcome.ok && outcome.value ? outcome.content : parsed.ok ? outcome.content : payload
  return { content, meta }
}

function proofreadBudget(call: ProofreadCall): ChunkBudget | null {
  const { options, env, ctx } = call
  const resolved = resolveLlmOptions({ ...options }, env, 'proofread')
  const system = resolved.systemPrompt ?? PROOFREAD_SYSTEM_PROMPT
  const userPrefix = renderPrompt(resolved.userPrompt ?? PROOFREAD_USER_PROMPT, { text: '' })
  const overhead = estimateOverhead(system, userPrefix)
  return resolveChunkBudget({
    ctx,
    input: {
      model: resolved.model,
      outputReserve:
        options.outputReserve ??
        options.maxTokens ??
        resolveTunedNum('DEFAULT_OUTPUT_RESERVE', DEFAULT_OUTPUT_RESERVE, env, ctx),
      overhead,
      reserve: options.reserve,
    },
    llmConfig: resolved,
  })
}

/**
 * Proofreads pre-built group XMLs (one LLM call each) on the shared {@link processChunks}
 * loop and merges the results by id. Used by `proofread` and `proofread-xml`.
 */
async function proofreadGroupXmls(
  groupXmls: string[],
  call: ProofreadCall,
): Promise<{ merged: Map<number, string>; meta: ProofreadMeta }> {
  const { variant } = call
  type GroupOutcome = { map: Map<number, string>; rawXml: string; meta: ProofreadMeta }
  const outcome = await processChunks<GroupOutcome[]>({
    chunks: groupXmls,
    process: async (groupXml) => {
      const groupIds = parseResultBlocks(groupXml, 'text').map((b) => b.id)
      const r = await runProofread(groupXml, groupIds, call)
      return [{ map: toResultMap(variant.parseAnswer(r.content)), rawXml: r.content, meta: r.meta }]
    },
    merge: (parts) => parts.flat(),
    concurrency: call.options.chunkConcurrency ?? 2,
  })

  const merged = new Map<number, string>()
  let rawXml = ''
  let attempts = 0
  let tokens = 0
  let lastFailure: string | undefined
  for (const o of outcome) {
    for (const [id, text] of o.map) merged.set(id, text)
    rawXml += o.rawXml
    attempts += o.meta.attempts ?? 0
    tokens += o.meta.tokens ?? 0
    if (o.meta.lastFailure) lastFailure = o.meta.lastFailure
  }
  return {
    merged,
    meta: { attempts, tokens, fallbackUsed: false, lastFailure, proofreadXml: rawXml },
  }
}

// ---------------------------------------------------------------------------
// Shared stage chain
// ---------------------------------------------------------------------------

/** Chain input: the flavour plus the options of the instance that received the envelope. */
type ProofreadJob = {
  env: Envelope<string>
  variant: ProofreadVariant
  options: ProofreadOptions & ProofreadChunkOptions
  chunkMode: ProofreadChunkMode
}
/** Stage payload after `prepare`: the numbered blocks and the payload built from them. */
type ProofreadPrepared = ProofreadJob & { blocks: ResultBlock[]; payload: string }
/** After `plan`: budget and group XMLs, both null when chunking does not apply. */
type ProofreadPlanned = ProofreadPrepared & {
  budget: ChunkBudget | null
  groupXmls: string[] | null
}
/** After `run`: what the pass produced and how many model calls it took. */
type ProofreadDone = ProofreadPlanned & { run: ProofreadRun; meta: ProofreadMeta; chunks: number }

/** The LLM plumbing of one pass, rebuilt from the chain payload and the current context. */
function proofreadCall(s: ProofreadJob, ctx: ToolContext): ProofreadCall {
  return { variant: s.variant, options: s.options, env: s.env, ctx }
}

/** Stage: flavour-specific split of the item into numbered blocks plus the model payload. */
const proofreadPrepareStage = defineStage(
  'prepare',
  (s: ProofreadJob): ProofreadPrepared => ({ ...s, ...s.variant.prepare(itemOf(s.env)) }),
)

/** Stage: single call or one call per budget-sized group. */
const proofreadPlanStage = defineStage(
  'plan',
  (s: ProofreadPrepared, ctx: ToolContext): ProofreadPlanned => {
    // Chunking is off unless the flavour groups, the mode asks for it and the payload
    // does not fit the budget on its own.
    let budget: ChunkBudget | null = null
    let groupXmls: string[] | null = null
    if (s.variant.group && s.chunkMode !== 'shrink') {
      const resolved = proofreadBudget(proofreadCall(s, ctx))
      if (
        resolved &&
        !(s.chunkMode === 'auto' && countTextTokens(s.payload) <= resolved.inputBudget)
      ) {
        budget = resolved
        groupXmls = s.variant.group(s.blocks, resolved)
      }
    }
    return { ...s, budget, groupXmls }
  },
)

/** Stage: the model work — one retrying prompt, or the chunk loop merged back by id. */
const proofreadRunStage = defineStage(
  'run',
  async (s: ProofreadPlanned, ctx: ToolContext): Promise<ProofreadDone> => {
    const call = proofreadCall(s, ctx)
    if (s.groupXmls) {
      const r = await proofreadGroupXmls(s.groupXmls, call)
      return {
        ...s,
        run: { answer: '', merged: r.merged },
        meta: r.meta,
        chunks: s.groupXmls.length,
      }
    }
    const expectedIds = s.blocks.map((block) => block.id)
    const r = await runProofread(s.payload, expectedIds, call)
    return { ...s, run: { answer: r.content }, meta: r.meta, chunks: 0 }
  },
)

/** Stage: rebuild the item, publish the diagnostics meta and (when chunked) the chunk record. */
const proofreadAssembleStage = defineStage('assemble', (s: ProofreadDone) => {
  const wrapped = withItem(s.env, s.variant.wrap(s.blocks, s.run))
  const next: Envelope<string> = {
    ...wrapped,
    meta: { ...s.env.meta, [s.variant.metaKey]: s.meta },
  }
  if (s.chunks > 0 && s.budget && s.variant.chunksVariable) {
    return setVariable(next, s.variant.chunksVariable, toChunkRecord(s.budget, s.chunks))
  }
  return next
})

/**
 * The proofreading flow as an interceptable stage chain: `prepare` → `plan` → `run` →
 * `assemble`. All three flavours share it, so an interceptor tells them apart through
 * `input.variant.name`; `run` is where the retry loop and chunk concurrency become visible.
 */
export const proofreadVariantChain = wrap<ProofreadJob, Envelope<string>, ToolContext>(
  'proofread',
  proofreadPrepareStage,
  proofreadPlanStage,
  proofreadRunStage,
  proofreadAssembleStage,
)

// ---------------------------------------------------------------------------
// Shared factory
// ---------------------------------------------------------------------------

/**
 * Builds a proofreading tool from a flavour description: one call over the whole input
 * (`shrink`), or one call per budget-sized group (`chunk` / `auto`) merged back by id. The
 * invoke is the {@link proofreadVariantChain} stage chain.
 */
function createProofreadVariantTool(
  variant: ProofreadVariant,
  options: ProofreadOptions & ProofreadChunkOptions = {},
): Tool<string, string> {
  const { chunkMode = 'shrink', ...proofOptions } = options
  const itemDescription =
    variant.metaKey === 'proofreadXml'
      ? 'paragraph XML (`<results>` with `<id>` + `<text>`) to proofread'
      : variant.metaKey === 'proofreadProperties'
        ? 'Java-properties text (`<id>=<text>` per line) to proofread'
        : 'plain text to proofread; split into blank-line paragraphs'
  const args = [
    itemArg({ type: 'string', description: itemDescription }),
    variableArg({
      name: 'schemaDocLlm',
      type: 'object',
      description: 'LLM option overrides (model, temperature, maxTokens, routerUrl)',
    }),
    variableArg({
      name: `${variant.optionKey}Prompt`,
      type: 'string',
      description: 'user prompt override',
    }),
    variableArg({
      name: `${variant.optionKey}SystemPrompt`,
      type: 'string',
      description: 'system prompt override',
    }),
    metaArg({
      name: variant.metaKey,
      type: 'object',
      description: 'written: LLM diagnostics (attempts, tokens, lastFailure, raw response)',
    }),
    ...(variant.chunksVariable
      ? [
          variableArg({
            name: variant.chunksVariable,
            type: 'object' as const,
            direction: 'out' as const,
            description: 'written: chunk record when the input was chunked',
          }),
        ]
      : []),
  ]

  return defineTool<string, string>({
    name: variant.name,
    version: variant.version,
    description: variant.description,
    annotations: variant.annotations,
    args,
    invoke: (env, ctx) =>
      proofreadVariantChain({ env, variant, options: proofOptions, chunkMode }, ctx),
  })
}

// ---------------------------------------------------------------------------
// Tool: proofread (plain text)
// ---------------------------------------------------------------------------

/**
 * Builds an LLM proofreading tool for plain text: the text is split into blank-line
 * paragraphs, sent to the LLM as XML, and rebuilt from the returned `<proofread>` blocks.
 * English by default; pass custom `systemPrompt`/`userPrompt` for other text kinds.
 */
export function createProofreadTool(
  options: ProofreadOptions & ProofreadChunkOptions = {},
): Tool<string, string> {
  return createProofreadVariantTool(
    {
      name: 'proofread',
      version: '1.1.0',
      description:
        'Proofreads plain text with an LLM through the OpenRouter proxy. Splits the text into ' +
        'paragraphs, sends XML to the model, and returns the corrected text. English by default; ' +
        'prompts are fully overridable. Supports shrink/chunk/auto modes.',
      annotations: proofreadAnnotations(
        'TL227',
        'proofread',
        'Proofreads plain text with paragraph-aware LLM prompts.',
      ),
      system: PROOFREAD_SYSTEM_PROMPT,
      user: PROOFREAD_USER_PROMPT,
      optionKey: 'proofread',
      prepare: (input) => {
        const blocks = input
          .split(/\n\s*\n/)
          .map((text) => text.trim())
          .filter((text) => text !== '')
          .map((text, index) => ({ id: index + 1, text }))
        return { blocks, payload: buildResultsXml(blocks.map((block) => block.text)) }
      },
      parseAnswer: parseProofreadAnswer,
      wrap: (blocks, run) =>
        proofreadParagraphs(
          blocks.map((block) => block.text),
          run.merged ?? toResultMap(parseProofreadAnswer(run.answer)),
        ).join('\n\n'),
      group: (blocks, budget) => {
        let start = 1
        return groupItemsToBudget({
          items: blocks.map((block) => block.text),
          budget,
          weigh: (group) => countTextTokens(buildResultsXml(group)),
          render: (group) => {
            const groupXml = buildResultsXml(group, start)
            start += group.length
            return groupXml
          },
        })
      },
      chunksVariable: 'proofreadChunks',
      metaKey: 'proofread',
    },
    options,
  )
}

/** Default proofreading tool: English text, bundled prompts. */
export const proofreadTool = createProofreadTool()

// ---------------------------------------------------------------------------
// Tool: proofread-xml (sub tool)
// ---------------------------------------------------------------------------

/**
 * Lower-level proofreading sub tool: the input is already the XML expected by the model
 * (`<results>` with `<id>` + `<text>`), and the output is the model's XML
 * (`<id>` + `<proofread>`) — handy when callers already hold paragraph XML.
 */
export function createProofreadXmlTool(
  options: ProofreadXmlOptions & ProofreadChunkOptions = {},
): Tool<string, string> {
  return createProofreadVariantTool(
    {
      name: 'proofread-xml',
      version: '1.1.0',
      description:
        'Lower-level proofreading sub tool. Accepts the paragraph XML expected by the proofreader ' +
        'and returns the raw `<proofread>` XML from the LLM. Supports chunk modes.',
      annotations: proofreadAnnotations(
        'TL228',
        'proofread-xml',
        'Proofreads raw paragraph XML and returns corrected XML.',
      ),
      system: PROOFREAD_SYSTEM_PROMPT,
      user: PROOFREAD_USER_PROMPT,
      optionKey: 'proofread',
      prepare: (input) => ({ blocks: parseResultBlocks(input, 'text'), payload: input }),
      parseAnswer: parseProofreadAnswer,
      wrap: (blocks, run) => {
        if (!run.merged) return run.answer
        const originalMap = toResultMap(blocks)
        const ordered = blocks.map(
          (block) => run.merged?.get(block.id) ?? originalMap.get(block.id) ?? '',
        )
        return buildResultsXml(proofreadParagraphs(ordered, run.merged), 1, 'proofread')
      },
      group: (blocks, budget) =>
        groupItemsToBudget({
          items: blocks.map(
            (block) =>
              `  <result>\n    <id>${block.id}</id>\n    <text>${escapeXml(block.text)}</text>\n  </result>`,
          ),
          budget,
          weigh: (group) => countTextTokens(wrapResults(group)),
          render: wrapResults,
        }),
      chunksVariable: 'proofreadXmlChunks',
      metaKey: 'proofreadXml',
    },
    options,
  )
}

/** Default XML proofreading sub tool. */
export const proofreadXmlTool = createProofreadXmlTool()

// ---------------------------------------------------------------------------
// Tool: proofread-properties (sub tool)
// ---------------------------------------------------------------------------

/**
 * Lower-level proofreading sub tool using Java properties format: input is one
 * `key=value` per line (key = id/line number, value = original text), output the same
 * keys with proofread values.
 */
export function createProofreadPropertiesTool(
  options: ProofreadOptions = {},
): Tool<string, string> {
  return createProofreadVariantTool(
    {
      name: 'proofread-properties',
      version: '1.0.0',
      description:
        'Lower-level proofreading sub tool using Java properties format. ' +
        'Accepts one key=value per line (key = id/line number, value = original text) ' +
        'and returns the same keys with proofread values.',
      annotations: proofreadAnnotations(
        'TL226',
        'proofread-properties',
        'Proofreads Java-properties formatted text.',
      ),
      system: PROOFREAD_PROPERTIES_SYSTEM_PROMPT,
      user: PROOFREAD_PROPERTIES_USER_PROMPT,
      optionKey: 'proofreadProperties',
      prepare: (input) => ({ blocks: parsePropertiesBlock(input), payload: input }),
      parseAnswer: (content) => parsePropertiesBlock(content),
      wrap: (blocks, run) => {
        const proofreadMap = toResultMap(parsePropertiesBlock(run.answer))
        const originalMap = toResultMap(blocks)
        return blocks
          .map((block) => {
            const value = proofreadMap.has(block.id)
              ? (proofreadMap.get(block.id) ?? '')
              : (originalMap.get(block.id) ?? '')
            return `${block.id}=${escapeProperties(value)}`
          })
          .join('\n')
      },
      metaKey: 'proofreadProperties',
    },
    options,
  )
}

/** Default properties proofreading sub tool. */
export const proofreadPropertiesTool = createProofreadPropertiesTool()
