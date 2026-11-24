import { category, defineTool, mapConcurrent, setVariable, tool, withItem } from '@mt/core'
import type { Exchange, Tool, ToolContext } from '@mt/core'
import type { TranslateInput, TranslateOutput } from '../../core/translate-text.js'
import { positiveInteger } from '../../core/values.js'
import { DEFAULT_CONCURRENCY } from './constants.js'
import { createHeadlessGoogleEngine } from './headless-engine.js'
import { createRemoteGoogleEngine, normalizeRemoteTranslateUrl } from './remote-engine.js'
import type {
  BrowserTranslateInput,
  BrowserTranslateOptions,
  BrowserTranslateOutput,
  BrowserTranslateVariable,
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
    annotations: [
      tool('TL247', {
        name: 'browser-translate',
        description:
          'Translates text through headless Chrome and the Google Translate web endpoint.',
        refs: [],
      }),
      category(['translator']),
    ],
    async invoke(
      env: Exchange<TranslateInput>,
      _ctx: ToolContext,
    ): Promise<Exchange<TranslateOutput>> {
      const selected = selectEngine()
      const inputs = env.items ?? [env.item]
      const outputs: TranslateOutput[] = []
      const infos: BrowserTranslateVariable[] = []

      for await (const result of mapConcurrent(iterate(inputs), concurrency, async (input) =>
        translateOne(input, options, selected),
      )) {
        outputs.push(result.output)
        infos.push(result.info)
      }

      const first = outputs[0] ?? emptyOutput()
      let next = withItem(env, first)
      const info = env.items ? infos : infos[0]
      if (info) next = setVariable(next, 'browserTranslate', info)
      return env.items ? { ...next, items: outputs } : next
    },
  })
}

export const browserTranslate = createBrowserTranslate()
