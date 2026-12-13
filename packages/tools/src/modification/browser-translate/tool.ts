import {
  category,
  defineStage,
  defineTool,
  itemArg,
  itemOf,
  mapConcurrent,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'
import { toolStageChain } from '../../core/stage-chain.js'
import type { TranslateInput, TranslateOutput } from '../../core/translate-text.js'
import { positiveInteger } from '../../core/values.js'
import { DEFAULT_CONCURRENCY } from './constants.js'
import { createHeadlessGoogleEngine } from './headless-engine.js'
import { createRemoteGoogleEngine, normalizeRemoteTranslateUrl } from './remote-engine.js'
import type {
  BrowserTranslateInput,
  BrowserTranslateOptions,
  BrowserTranslateOutput,
  EngineSelection,
  TranslateResult,
} from './types.js'

// The `browser-translate` tool: picks an engine and translates each exchange item.

function emptyOutput(): BrowserTranslateOutput {
  return {
    translatedText: '',
    engine: 'google-endpoint',
    model: 'google-translate-web',
    ms: 0,
  }
}

function resolveTargetLang(input: BrowserTranslateInput, options: BrowserTranslateOptions): string {
  const targetLang = input.targetLang?.trim() || options.targetLang?.trim()
  if (!targetLang) {
    throw new Error('browser-translate: targetLang is required (input.targetLang or tool option)')
  }
  return targetLang
}

async function translateOne(
  input: TranslateInput,
  options: BrowserTranslateOptions,
  selection: EngineSelection,
): Promise<TranslateResult> {
  const targetLang = resolveTargetLang(input, options)
  const sourceLang = input.sourceLang?.trim() || 'auto'
  const transport = selection.transport
  const endpoint = selection.endpoint

  if (!input.text.trim()) {
    return {
      output: emptyOutput(),
      info: {
        engine: 'google-endpoint',
        model: 'google-translate-web',
        ms: 0,
        targetLang,
        sourceLang,
        transport,
        ...(endpoint ? { endpoint } : {}),
      },
    }
  }

  const started = performance.now()
  const translatedText = await selection.engine.translate({
    text: input.text,
    sourceLang,
    targetLang,
  })
  const ms = Math.max(0, Math.round(performance.now() - started))

  return {
    output: {
      translatedText,
      engine: 'google-endpoint',
      model: 'google-translate-web',
      ms,
    },
    info: {
      engine: 'google-endpoint',
      model: 'google-translate-web',
      ms,
      targetLang,
      sourceLang,
      transport,
      ...(endpoint ? { endpoint } : {}),
    },
  }
}

async function* iterate<T>(items: readonly T[]): AsyncIterable<T> {
  for (const item of items) yield item
}

/**
 * Chain input: the envelope plus what one tool instance owns (its options, the resolved
 * concurrency and the lazy engine selector), so a single module-level chain backs every
 * `createBrowserTranslate(options)` instance.
 */
type BrowserRun = {
  env: Exchange<TranslateInput>
  options: BrowserTranslateOptions
  concurrency: number
  selectEngine: () => EngineSelection
}
/** After `engine`: the instance's engine selection (launched on first use). */
type BrowserSelected = BrowserRun & { selected: EngineSelection }
/** After `translate`: one result per exchange item, in item order. */
type BrowserBatch = BrowserSelected & { results: TranslateResult[] }

/** Stage: pick the engine — headless Chrome, remote worker, or an injected one. */
const engineStage = defineStage(
  'engine',
  (run: BrowserRun): BrowserSelected => ({
    ...run,
    selected: run.selectEngine(),
  }),
)

/** Stage: translate every item, bounded-concurrent, order preserved. */
const browserTranslateStage = defineStage(
  'translate',
  async (s: BrowserSelected): Promise<BrowserBatch> => {
    const results: TranslateResult[] = []
    for await (const result of mapConcurrent(
      iterate(s.env.items ?? [itemOf(s.env)]),
      s.concurrency,
      (input) => translateOne(input, s.options, s.selected),
    )) {
      results.push(result)
    }
    return { ...s, results }
  },
)

/** Stage: first output becomes the item, per-item info goes to the `browserTranslate` variable. */
const browserTranslateRecordStage = defineStage('record', (s: BrowserBatch) => {
  const outputs = s.results.map((result) => result.output)
  const first = outputs[0] ?? emptyOutput()
  let next = withItem(s.env, first)
  const infos = s.results.map((result) => result.info)
  const info = s.env.items ? infos : infos[0]
  if (info) next = setVariable(next, 'browserTranslate', info)
  return s.env.items ? { ...next, items: outputs } : next
})

/**
 * `browser-translate` stages: `engine` → `translate` → `record`. The `translate` stage is where
 * engine latency and per-chunk failures become observable.
 */
export const browserTranslateStages = [
  engineStage,
  browserTranslateStage,
  browserTranslateRecordStage,
] as const

/** Create a browser-backed translation tool; the engine is launched lazily per instance. */
export function createBrowserTranslate(
  options: BrowserTranslateOptions = {},
): Tool<TranslateInput, TranslateOutput> {
  const concurrency = positiveInteger(options.concurrency, DEFAULT_CONCURRENCY)
  let selection: EngineSelection | undefined

  const selectEngine = (): EngineSelection => {
    if (selection) return selection

    if (options.engine) {
      selection = {
        engine: options.engine,
        transport: options.engine.transport ?? 'local',
        ...(options.engine.endpoint ? { endpoint: options.engine.endpoint } : {}),
      }
      return selection
    }

    const remoteUrl =
      options.remoteUrl?.trim() || process.env.MT_BROWSER_TRANSLATE_URL?.trim() || undefined
    if (remoteUrl) {
      const endpoint = normalizeRemoteTranslateUrl(remoteUrl)
      const remoteToken =
        options.remoteToken?.trim() || process.env.MT_BROWSER_TRANSLATE_TOKEN?.trim() || undefined
      selection = {
        engine: createRemoteGoogleEngine({
          url: endpoint,
          token: remoteToken,
          timeoutMs: options.timeoutMs,
          retries: options.remoteRetries,
        }),
        transport: 'remote',
        endpoint,
      }
      return selection
    }

    selection = { engine: createHeadlessGoogleEngine(options), transport: 'local' }
    return selection
  }

  return defineTool<TranslateInput, TranslateOutput>({
    name: 'browser-translate',
    version: '1.0.0',
    description:
      'Translates text through a headless Chrome page backed by the Google Translate web endpoint.',
    args: [
      itemArg({
        type: 'object',
        description:
          '`{ text, targetLang?, sourceLang? }` or a batch of them; `targetLang` falls back to the tool option',
      }),
      variableArg({
        name: 'browserTranslate',
        type: 'object',
        description: 'written: engine/model/ms and language info per item (array for a batch)',
        direction: 'out',
      }),
    ],
    annotations: [
      tool('TL247', {
        name: 'browser-translate',
        description:
          'Translates text through headless Chrome and the Google Translate web endpoint.',
        refs: [],
      }),
      category(['translator']),
    ],
    invoke: (env, ctx) =>
      toolStageChain<BrowserRun, Exchange<TranslateOutput>, ToolContext>(
        'browser-translate',
        ctx,
        env.id,
        ...browserTranslateStages,
      )({ env, options, concurrency, selectEngine }, ctx),
  })
}

export const browserTranslate = createBrowserTranslate()
