import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { Cache } from '@mt/core'
import type { ProcessInstall } from '@mt/core'
import {
  type InstalledLlmProvider,
  type LlmRequest,
  type MockSource,
  type RuGender,
  type SchemaDocLlmCall,
  installLlmProvider,
  mockLlmChoice,
  mockLlmClient,
  summarizeHeuristic,
  withCache,
} from '@mt/tools'
import { assertRealBackend, llmCacheEnabled, usesMockBackend } from './llm.js'
import { MOCK_NER_ANSWER } from './mock-ner.js'

/**
 * Process-level sample mock, used fluently:
 *
 *   export default defineProcess([...], { id: '...' }).install(installSampleMock())
 *
 * The returned installer is a no-op unless the resolved backend is `mock`, so a real backend
 * never gets the mock installed.
 */
export function installSampleMock(): ProcessInstall {
  return {
    install() {
      if (!usesMockBackend()) return
      assertRealBackend('sample2', 'mock')
      mockProvider(sampleMockAnswer).install()
    },
  }
}

/**
 * The mock already mirrors a real backend through the same `llm.cache` switch, so an offline
 * rerun shows the same cache hits (and the same `MT_FORCE_CHAPTERS` escape) as a paid one.
 */
function mockProvider(source: MockSource): InstalledLlmProvider {
  const choice = mockLlmChoice(source, 'mock')
  if (!llmCacheEnabled()) {
    return { ...choice, install: () => installLlmProvider(choice) }
  }
  const client = withCache(mockLlmClient(source), new Cache(join(process.cwd(), '.mt')), {
    namespace: 'mock',
    backend: { provider: 'mock' },
  })
  const schemaCall: SchemaDocLlmCall = async (input) => {
    const messages = input.systemPrompt
      ? [{ role: 'system' as const, content: input.systemPrompt }, ...input.messages]
      : input.messages
    const response = await client.chatCompletion({
      messages,
      model: input.model ?? choice.model,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      ...(input.responseFormat !== undefined ? { responseFormat: input.responseFormat } : {}),
    })
    return {
      content: response.content,
      model: response.model,
      tokens: response.usage.totalTokens,
      promptTokens: response.usage.promptTokens,
      completionTokens: response.usage.completionTokens,
      ...(response.finishReason !== undefined ? { finishReason: response.finishReason } : {}),
    }
  }
  const provider = { ...choice, schemaCall }
  return { ...provider, install: () => installLlmProvider(provider) }
}

let xmlCalls = 0

/** One answer source for every sample2 LLM stage. */
export function sampleMockAnswer(req: LlmRequest): string {
  const system = systemText(req)
  const user = lastUser(req)

  // Every `xml` prompt (batch titles and chapter body blocks) wraps its input in
  // `<result><id>N</id><origin>..</origin></result>` and expects a mirrored reply.
  if (hasXmlBlocks(user)) return xmlBlocksAnswer(system, user)
  if (system.includes('The text is a chapter title')) return translateLatin(user)
  if (system.includes('Chapter summary (context only')) {
    return xmlBlocksAnswer(system, user)
  }
  if (system.includes('Web Novel Summary Notes Generator')) {
    const heading = /^#\s+.+$/m.exec(user)
    const body = heading ? user.slice((heading.index ?? 0) + heading[0].length) : user
    return summarizeHeuristic(body, { sentences: 3 }).replace(/\s+/g, ' ').trim()
  }
  if (system.includes('Web Novel Glossary Extractor')) return MOCK_NER_ANSWER
  if (system.includes('LLM_TYPO_FIX_PROMPT') || system.includes('Fix only obvious typos')) {
    return repairText(user, system)
  }
  return 'mock'
}

/** Spelling defects the offline mock knows how to repair (the fixture book's seeded typos). */
const TYPO_REPAIRS: Readonly<Record<string, string>> = {
  recieved: 'received',
  definately: 'definitely',
  seperate: 'separate',
  adress: 'address',
  occured: 'occurred',
  untill: 'until',
  wich: 'which',
}

/** Subject pronoun of a pinned Russian gender. */
const PIN_PRONOUN: Record<RuGender, string> = { m: 'he', f: 'she', n: 'it' }

/** One gender line of the merged preprocess prompt: `- Nadia: female (f)`. */
const PIN_LINE = /^[ \t]*-[ \t]*(.+?)[ \t]*:[ \t]*(?:male|female|neuter)[ \t]*\(([mfn])\)[ \t]*$/gm

/** Keeps the sentence-initial capital of the replaced word. */
function matchCase(sample: string, value: string): string {
  return /^[A-Z]/.test(sample) ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : value
}

/** The pinned characters the prompt asks the model to keep gender-consistent. */
function pinsOf(system: string): { term: string; pronoun: string }[] {
  const pins: { term: string; pronoun: string }[] = []
  for (const match of system.matchAll(PIN_LINE)) {
    const term = match[1]
    const gender = match[2]
    if (term === undefined) continue
    if (gender !== 'm' && gender !== 'f' && gender !== 'n') continue
    pins.push({ term, pronoun: PIN_PRONOUN[gender] })
  }
  return pins
}

/**
 * The mock's answer to a typo/proofread request: dictionary repairs, plus subject-pronoun
 * agreement on every line that names a pinned character. Both stay inside the line, so the
 * reply passes `createLlmTypoFix`'s line-count guard exactly as a compliant model's would — and
 * it only changes a pronoun when the preprocess prompt actually carried that character's pin,
 * which is what makes the gender branch observable in the written chapter.
 */
function repairText(user: string, system: string): string {
  const pins = pinsOf(system)
  return user
    .split('\n')
    .map((line) => {
      let out = line.replace(/[A-Za-z]+/g, (word) => {
        const fixed = TYPO_REPAIRS[word.toLowerCase()]
        return fixed ? matchCase(word, fixed) : word
      })
      for (const pin of pins) {
        if (!line.includes(pin.term)) continue
        out = out.replace(/\b(?:he|she)\b/gi, (pronoun) => matchCase(pronoun, pin.pronoun))
      }
      return out
    })
    .join('\n')
}

/** True when the user prompt carries `<result><id>N</id>..</result>` blocks. */
function hasXmlBlocks(user: string): boolean {
  return /<result>\s*<id>\s*\d+\s*<\/id>/.test(user)
}

/**
 * Mirrors `<result><id>N</id><origin>text</origin></result>` blocks as
 * `<result><id>N</id><translated>..</translated></result>`. This covers both the batch
 * title request and the chapter body request, and tolerates a missing `<origin>`.
 */
function xmlBlocksAnswer(system: string, user: string): string {
  const log = process.env.MT_TRANSLATE_PROMPT_LOG
  if (log) appendFileSync(log, `${JSON.stringify({ system, user })}\n`)
  xmlCalls += 1
  // Fail both attempts of the first body block, so the per-line fallback has to take over.
  if (process.env.MT_MOCK_FLAKY === '1' && (xmlCalls === 2 || xmlCalls === 3)) return ''

  const out: string[] = []
  for (const block of user.matchAll(/<result>([\s\S]*?)<\/result>/g)) {
    const inner = block[1] ?? ''
    const id = /<id>\s*(\d+)\s*<\/id>/.exec(inner)?.[1]
    if (id === undefined) continue
    const origin = /<origin>([\s\S]*?)<\/origin>/.exec(inner)?.[1] ?? ''
    out.push(`<result><id>${id}</id><translated>${translateLatin(origin)}</translated></result>`)
  }
  if (out.length === 0) return translateLatin(user)
  return out.join('\n')
}

function systemText(req: LlmRequest): string {
  const messages = req.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
  return [...(req.system ? [req.system] : []), ...messages].join('\n')
}

function lastUser(req: LlmRequest): string {
  return [...req.messages].reverse().find((message) => message.role === 'user')?.content ?? ''
}

function translateLatin(text: string): string {
  return text.replace(/[A-Za-z]+/g, 'слово')
}
