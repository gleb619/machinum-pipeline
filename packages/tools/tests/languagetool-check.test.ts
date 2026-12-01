import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getVariable, itemOf, toExchange } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LanguageToolCheckResponse, LanguageToolError } from '../src/core/languagetool.js'
import { languagetoolCheckTool } from '../src/verification/languagetool-check.js'

interface FetchCall {
  url: string
  init: RequestInit
}

function stubFetch(handler: (call: FetchCall, index: number) => Response | Promise<Response>) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init: init ?? {} }
    calls.push(call)
    return handler(call, calls.length - 1)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

/** Test envelope: the payload travels as the `item` variable (no `Exchange.item` field). */
function exchange(item: unknown, extra: Record<string, unknown> = {}) {
  return toExchange<unknown>({ id: 'ex-test', item, meta: {}, ...extra })
}

function ctxFor(root: string): ToolContext {
  return {
    run: { global: { project: { name: 'p', root }, env: {}, settings: {} } },
  } as unknown as ToolContext
}

function checkResponse(matches: LanguageToolCheckResponse['matches']): Response {
  return new Response(JSON.stringify({ software: { name: 'LanguageTool' }, matches }), {
    status: 200,
  })
}

describe('languagetoolCheckTool', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-lt-check-'))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it('checks text and reports issues with global offsets', async () => {
    const { fetchImpl, calls } = stubFetch(() =>
      checkResponse([
        {
          message: 'Possible agreement error',
          offset: 5,
          length: 3,
          replacements: [{ value: 'is' }],
          rule: { id: 'HE_VERB_AGR', issueType: 'grammar', category: { id: 'GRAMMAR' } },
        },
      ]),
    )
    const tool = languagetoolCheckTool({ fetch: fetchImpl })

    const out = await tool.invoke(exchange('This are fine'), ctxFor(testDir))

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('http://127.0.0.1:8010/v2/check')
    expect(itemOf(out).source).toBe('languagetool')
    expect(itemOf(out).summary.chunks).toBe(1)
    expect(itemOf(out).summary.issues).toBe(1)
    expect(itemOf(out).summary.byCategory).toEqual({ GRAMMAR: 1 })
    expect(itemOf(out).issues[0]?.globalOffset).toBe(5)
    expect(getVariable(out, 'languagetoolIssues')).toEqual(itemOf(out).issues)
    expect(itemOf(out).checker.language).toBe('en-US')
    expect(itemOf(out).checker.level).toBe('picky')
  })

  it('accepts { text } items and writes the report atomically', async () => {
    const { fetchImpl } = stubFetch(() =>
      checkResponse([
        {
          message: 'spelling',
          offset: 0,
          length: 4,
          rule: { id: 'MORFOLOGIK_RULE_EN_US', category: { id: 'TYPOS' } },
        },
      ]),
    )
    const tool = languagetoolCheckTool({
      fetch: fetchImpl,
      reportPath: './reports/lt.json',
    })

    await tool.invoke(exchange({ text: 'wrod' }), ctxFor(testDir))

    const report = JSON.parse(await readFile(join(testDir, 'reports', 'lt.json'), 'utf-8'))
    expect(report.source).toBe('languagetool')
    expect(report.issues[0].globalOffset).toBe(0)
  })

  it('retries a retryable status and succeeds on the next attempt', async () => {
    const { fetchImpl, calls } = stubFetch((_call, index) =>
      index === 0
        ? new Response('busy', { status: 503 })
        : checkResponse([{ message: 'm', offset: 0, length: 1 }]),
    )
    const sleep = vi.fn(async () => {})
    const tool = languagetoolCheckTool({ fetch: fetchImpl, sleep, maxAttempts: 3 })

    const out = await tool.invoke(exchange('x'), ctxFor(testDir))

    expect(calls).toHaveLength(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(itemOf(out).summary.issues).toBe(1)
  })

  it('does not retry an invalid-language 400', async () => {
    const { fetchImpl, calls } = stubFetch(
      () => new Response('unsupported language', { status: 400 }),
    )
    const sleep = vi.fn(async () => {})
    const tool = languagetoolCheckTool({ fetch: fetchImpl, sleep, maxAttempts: 3 })

    const error = await tool.invoke(exchange('x'), ctxFor(testDir)).catch((err: unknown) => err)

    expect(calls).toHaveLength(1)
    expect(sleep).not.toHaveBeenCalled()
    expect(error).toBeInstanceOf(LanguageToolError)
    expect((error as LanguageToolError).status).toBe(400)
    expect((error as LanguageToolError).message).toContain('unsupported language')
  })

  it('checks every item of a batch and tags the item index', async () => {
    const { fetchImpl } = stubFetch(() =>
      checkResponse([{ message: 'm', offset: 0, length: 1, rule: { id: 'R' } }]),
    )
    const tool = languagetoolCheckTool({ fetch: fetchImpl })

    const out = await tool.invoke(
      { ...exchange(undefined), items: ['one', 'two'] },
      ctxFor(testDir),
    )

    expect(itemOf(out).summary.issues).toBe(2)
    expect(itemOf(out).summary.chunks).toBe(2)
    expect(itemOf(out).issues.map((issue) => issue.itemIndex)).toEqual([0, 1])
  })

  it('dedupes a match repeated by overlapping chunks', async () => {
    // Both chunks report the same document region (global offset 5): the first at its own
    // offset 5, the second at offset 2 because it starts 3 characters earlier (overlap 2).
    const { fetchImpl } = stubFetch((_call, index) =>
      checkResponse([
        {
          message: 'm',
          offset: index === 0 ? 5 : 2,
          length: 3,
          rule: { id: 'R' },
        },
      ]),
    )
    const tool = languagetoolCheckTool({
      fetch: fetchImpl,
      maxChars: 5,
      overlap: 2,
    })

    const out = await tool.invoke(exchange('abcdefghij'), ctxFor(testDir))
    expect(itemOf(out).issues).toHaveLength(1)
    expect(itemOf(out).issues[0]?.globalOffset).toBe(5)
  })
})
