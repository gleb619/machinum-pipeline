import { describe, expect, it } from 'vitest'
import type { GateState } from '../src/core/llm-gate.js'
import { translateText, translateToOutput } from '../src/core/translate-text.js'
import type { TranslateInput } from '../src/core/translate-text.js'

describe('translateText', () => {
  it('should have correct name and version', () => {
    expect(translateText.name).toBe('translate-text')
    expect(translateText.version).toBe('1.0.0')
  })

  it('should have invoke as a function', () => {
    expect(typeof translateText.invoke).toBe('function')
  })
})

describe('translateToOutput', () => {
  const state = (content: string): GateState<TranslateInput> =>
    ({
      input: { text: 'Hi.', targetLang: 'ru' },
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 7, calls: 1, cached: 0 },
      response: {
        content,
        model: 'm',
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 7 },
      },
    }) as GateState<TranslateInput>

  it('splits the <terms> report off the translation', () => {
    const out = translateToOutput(
      state('Привет.\n<terms>[{"term":"Grog","ru":"Грог","type":"character"}]</terms>'),
    )
    expect(out.translatedText).toBe('Привет.')
    expect(out.terms).toEqual([{ term: 'Grog', ru: 'Грог', type: 'character' }])
    expect(out.model).toBe('m')
    expect(out.tokens).toBe(7)
  })

  it('omits the key when the model reported nothing', () => {
    const out = translateToOutput(state('Привет.'))
    expect(out.translatedText).toBe('Привет.')
    expect(out.terms).toBeUndefined()
  })
})
