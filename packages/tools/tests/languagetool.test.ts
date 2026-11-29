import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getVariable, itemOf } from '@mt/core'
import type { ToolContext } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dockerComposeEmitter } from '../src/core/docker-compose.js'
import {
  type TextChunk,
  chunkText,
  dedupeIssues,
  mapMatchToIssue,
} from '../src/core/languagetool-chunker.js'
import { languagetoolInstallTool } from '../src/core/languagetool-install.js'
import {
  type LanguageToolCheckResponse,
  LanguageToolClient,
  LanguageToolError,
  languagetoolHealth,
} from '../src/core/languagetool.js'

interface FetchCall {
  url: string
  init: RequestInit
}

function stubFetch(handler: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: FetchCall = { url: String(input), init: init ?? {} }
    calls.push(call)
    return handler(call)
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

function exchange(item: unknown) {
  return { id: 'ex-test', variables: [], item, meta: {} }
}

function ctxFor(root: string): ToolContext {
  return {
    run: { global: { project: { name: 'p', root }, env: {}, settings: {} } },
  } as unknown as ToolContext
}

describe('LanguageToolClient', () => {
  it('posts form-urlencoded text to /v2/check and maps the response', async () => {
    const body: LanguageToolCheckResponse = {
      software: { name: 'LanguageTool', version: '6.6' },
      matches: [
        {
          message: 'Possible agreement error',
          offset: 5,
          length: 3,
          replacements: [{ value: 'is' }],
          rule: { id: 'HE_VERB_AGR', issueType: 'grammar', category: { id: 'GRAMMAR' } },
        },
      ],
    }
    const { fetchImpl, calls } = stubFetch(
      () => new Response(JSON.stringify(body), { status: 200 }),
    )
    const client = new LanguageToolClient('http://127.0.0.1:8010/', 5000, fetchImpl)

    const response = await client.checkText('This are fine', {
      language: 'en-US',
      level: 'picky',
      disabledRules: ['A', 'B'],
    })

    expect(calls).toHaveLength(1)
    const call = calls[0]
    expect(call?.url).toBe('http://127.0.0.1:8010/v2/check')
    expect(call?.init.method).toBe('POST')
    expect((call?.init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    )
    const params = new URLSearchParams(String(call?.init.body))
    expect(params.get('text')).toBe('This are fine')
    expect(params.get('language')).toBe('en-US')
    expect(params.get('level')).toBe('picky')
    expect(params.get('disabledRules')).toBe('A,B')
    expect(response.matches).toHaveLength(1)
    expect(response.matches[0]?.rule?.id).toBe('HE_VERB_AGR')
  })

  it('throws with the status and response body on non-2xx', async () => {
    const { fetchImpl } = stubFetch(() => new Response('bad language', { status: 400 }))
    const client = new LanguageToolClient('http://127.0.0.1:8010', 5000, fetchImpl)

    const error = await client.checkText('text').catch((err: unknown) => err)
    expect(error).toBeInstanceOf(LanguageToolError)
    const typed = error as LanguageToolError
    expect(typed.status).toBe(400)
    expect(typed.body).toBe('bad language')
    expect(typed.message).toContain('400')
    expect(typed.message).toContain('bad language')
  })

  it('lists language codes from /v2/languages', async () => {
    const payload = [
      { name: 'English (US)', code: 'en-US', longCode: 'en-US' },
      { name: 'German', code: 'de' },
    ]
    const { fetchImpl, calls } = stubFetch(
      () => new Response(JSON.stringify(payload), { status: 200 }),
    )
    const languages = await new LanguageToolClient('http://host:8010', 5000, fetchImpl).languages()

    expect(calls[0]?.url).toBe('http://host:8010/v2/languages')
    expect(languages).toEqual(['en-US', 'de'])
  })
})

describe('languagetoolHealth', () => {
  it('reports ok:false on a network error without throwing', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch

    const health = await languagetoolHealth('http://127.0.0.1:8010', { fetch: fetchImpl })
    expect(health.ok).toBe(false)
    expect(health.error).toContain('ECONNREFUSED')
  })

  it('reports the language count when the server answers', async () => {
    const { fetchImpl } = stubFetch(
      () => new Response(JSON.stringify([{ code: 'en-US' }]), { status: 200 }),
    )
    const health = await languagetoolHealth('http://127.0.0.1:8010', { fetch: fetchImpl })
    expect(health).toEqual({
      ok: true,
      baseUrl: 'http://127.0.0.1:8010',
      languageCount: 1,
    })
  })
})

describe('chunkText', () => {
  it('splits at paragraph boundaries with original offsets', () => {
    const text = 'Aaa.\n\nBbb.'
    const chunks = chunkText(text, { maxChars: 6 })
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Aaa.', 'Bbb.'])
    expect(chunks.map((chunk) => chunk.startOffset)).toEqual([0, 6])
    expect(chunks[1]?.endOffset).toBe(text.length)
  })

  it('falls back to sentence boundaries inside an over-long paragraph', () => {
    const chunks = chunkText('One. Two. Three.', { maxChars: 6 })
    expect(chunks.map((chunk) => chunk.startOffset)).toEqual([0, 5, 10])
  })

  it('hard-splits a unit longer than the budget', () => {
    const chunks = chunkText('abcdefghijkl', { maxChars: 5 })
    expect(chunks.map((chunk) => chunk.text)).toEqual(['abcde', 'fghij', 'kl'])
    expect(chunks.map((chunk) => chunk.startOffset)).toEqual([0, 5, 10])
  })

  it('extents a chunk backwards by the overlap', () => {
    const chunks = chunkText('One. Two.', { maxChars: 6, overlap: 2 })
    expect(chunks).toHaveLength(2)
    expect(chunks[1]?.startOffset).toBe(3)
    expect(chunks[1]?.text).toBe('. Two.')
  })

  it('returns no chunks for blank text', () => {
    expect(chunkText('   \n ', { maxChars: 10 })).toEqual([])
  })
})

describe('issue mapping', () => {
  const chunk: TextChunk = {
    id: 'chunk-0',
    text: 'This are fine',
    startOffset: 100,
    endOffset: 113,
  }

  it('adds the chunk offset to the match offset', () => {
    const issue = mapMatchToIssue(
      {
        message: 'agreement',
        offset: 5,
        length: 3,
        replacements: [{ value: 'is' }],
        rule: { id: 'HE_VERB_AGR', issueType: 'grammar', category: { id: 'GRAMMAR' } },
      },
      chunk,
    )
    expect(issue.globalOffset).toBe(105)
    expect(issue.text).toBe('are')
    expect(issue.ruleId).toBe('HE_VERB_AGR')
    expect(issue.category).toBe('GRAMMAR')
    expect(issue.replacements).toEqual(['is'])
  })

  it('dedupes issues from overlapping chunks', () => {
    const first = mapMatchToIssue({ message: 'm', offset: 1, length: 2 }, chunk)
    const second = mapMatchToIssue({ message: 'm', offset: 3, length: 2 }, chunk)
    const duplicate = { ...first }
    expect(dedupeIssues([first, duplicate, second])).toHaveLength(2)
  })
})

describe('languagetool-install', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-lt-install-'))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it('writes a loopback-bound compose file and probes readiness', async () => {
    const { fetchImpl } = stubFetch(
      () => new Response(JSON.stringify([{ code: 'en-US' }]), { status: 200 }),
    )
    const dockerCalls: string[][] = []
    const tool = languagetoolInstallTool({
      outPath: './compose.yml',
      docker: async (args) => {
        dockerCalls.push(args)
        return { stdout: '', stderr: '', exitCode: 0 }
      },
      fetch: fetchImpl,
      baseUrl: 'http://127.0.0.1:8010',
      readinessAttempts: 1,
    })

    const out = await tool.invoke(exchange(undefined), ctxFor(testDir))
    const content = await readFile(join(testDir, 'compose.yml'), 'utf-8')

    expect(content).toContain('  languagetool:')
    expect(content).toContain('image: docker.io/erikvl87/languagetool:6.5')
    expect(content).toContain('"127.0.0.1:8010:8010"')
    expect(content).toContain('Java_Xmx: "1g"')
    expect(content).toContain('mem_limit: 1536m')
    expect(dockerCalls[0]).toEqual(['compose', '-f', join(testDir, 'compose.yml'), 'up', '-d'])
    expect(itemOf(out).ok).toBe(true)
    expect(itemOf(out).languageCount).toBe(1)
    expect(getVariable(out, 'languagetoolServer')).toMatchObject({ ok: true })
  })

  it('returns ok:false with an actionable message when docker fails', async () => {
    const tool = languagetoolInstallTool({
      docker: async () => ({ stdout: '', stderr: 'no docker daemon', exitCode: 1 }),
      readinessAttempts: 1,
      baseUrl: 'http://127.0.0.1:8010',
    })

    const out = await tool.invoke(exchange(undefined), ctxFor(testDir))
    expect(itemOf(out).ok).toBe(false)
    expect(itemOf(out).error).toContain('docker compose up failed')
    expect(itemOf(out).error).toContain('no docker daemon')
  })

  it('returns ok:false when the server never becomes ready', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const tool = languagetoolInstallTool({
      docker: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
      fetch: fetchImpl,
      readinessAttempts: 1,
      readinessDelayMs: 0,
      baseUrl: 'http://127.0.0.1:8010',
    })

    const out = await tool.invoke(exchange(undefined), ctxFor(testDir))
    expect(itemOf(out).ok).toBe(false)
    expect(itemOf(out).error).toContain('not reachable')
  })
})

describe('docker-compose languagetool preset', () => {
  it('renders the preset without overrides', async () => {
    const testDir = await mkdtemp(join(tmpdir(), 'mt-lt-compose-'))
    try {
      const tool = dockerComposeEmitter({ services: ['languagetool'] })
      await tool.invoke(exchange(undefined), ctxFor(testDir))
      const content = await readFile(join(testDir, 'docker-compose.yml'), 'utf-8')
      expect(content).toContain('image: docker.io/erikvl87/languagetool:6.5')
      expect(content).toContain('"127.0.0.1:8010:8010"')
      expect(content).toContain('environment:')
    } finally {
      await rm(testDir, { recursive: true, force: true })
    }
  })
})
