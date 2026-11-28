import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TypeContentResponse } from '../src/messages.js'
import { type ExtensionSession, launchExtension, missingRequirements } from './extension-browser.js'
import {
  CHAPTER_PARAGRAPHS,
  CHAPTER_TITLE,
  type EditorEvent,
  type FixtureServer,
  startFixtureServer,
} from './fixture-server.js'

/**
 * UC042 / UC043 e2e: the unpacked Chrome extension against a real Chrome, a fixture
 * chapter page and a stub HTTP source.
 *
 * Browser dependency, so this suite is NOT part of `pnpm test` — run it with
 * `pnpm test:chrome`. Without Chrome, playwright-core or a built extension it skips and
 * prints the reason, never silently.
 *
 * The popup is opened as a tab (`chrome-extension://<id>/src/popup/popup.html`): Playwright
 * cannot click the toolbar action, and a tab-hosted popup is exactly the case the target-tab
 * resolver exists for — a plain active-tab query would scrape the popup's own DOM.
 */

const here = dirname(fileURLToPath(import.meta.url))
const extensionDir = join(here, '..', 'dist')
const blockers = missingRequirements(extensionDir)

if (blockers.length > 0) {
  console.warn(
    `[chrome-e2e] SKIPPED — UC042/UC043 need a browser. Reason(s):\n${blockers
      .map((reason) => `[chrome-e2e]   - ${reason}`)
      .join('\n')}`,
  )
}

/** The popup tab is an extension page: the only context allowed to message the worker. */
async function askExtension<T>(popup: Page, message: Record<string, unknown>): Promise<T> {
  return popup.evaluate((payload) => chrome.runtime.sendMessage(payload) as Promise<T>, message)
}

/** What the fixture editors saw: the `input` events, in order. */
async function editorEvents(page: Page): Promise<EditorEvent[]> {
  return page.evaluate(() =>
    (window as unknown as { __mtEvents: EditorEvent[] }).__mtEvents.slice(),
  )
}

describe.skipIf(blockers.length > 0)('UC042/UC043 chrome extension scrape + upload (e2e)', () => {
  let fixture: FixtureServer
  let session: ExtensionSession
  let page: Page
  let popup: Page

  beforeAll(async () => {
    fixture = await startFixtureServer()
    session = await launchExtension(extensionDir)
    page = await session.context.newPage()
    await page.goto(fixture.pageUrl)
    popup = await session.context.newPage()
    await popup.goto(`chrome-extension://${session.extensionId}/src/popup/popup.html`)
    await popup.waitForSelector('#scrapeBtn')
  }, 120_000)

  afterAll(async () => {
    await session?.close().catch(() => undefined)
    await fixture?.close()
  }, 60_000)

  /** Fresh chapter DOM: editors and event log must not leak between cases. */
  async function reloadFixture(): Promise<void> {
    await page.reload({ waitUntil: 'load' })
  }

  it('UC042: scraping the page posts the chapter into the HTTP source', async () => {
    const runId = 'uc042'
    await popup.fill('#backendUrl', fixture.origin)
    await popup.fill('#runId', runId)
    await popup.click('#scrapeBtn')
    await popup.waitForFunction(
      () => document.querySelector('#status')?.textContent?.includes('Success') ?? false,
      undefined,
      { timeout: 30_000 },
    )

    const post = fixture.posts.find((entry) => entry.runId === runId)
    expect(post, 'the stub recorded the POST').toBeDefined()
    expect(post?.item.title).toBe(CHAPTER_TITLE)
    expect(post?.item.url).toBe(fixture.pageUrl)
    for (const paragraph of CHAPTER_PARAGRAPHS) {
      expect(post?.item.content).toContain(paragraph)
    }
  })

  it('UC043: the upload message posts an item to the configured backend', async () => {
    const runId = 'uc043-upload'
    const item = { title: CHAPTER_TITLE, url: fixture.pageUrl, content: CHAPTER_PARAGRAPHS[0] }
    const response = await askExtension<{ success: boolean; error?: string }>(popup, {
      type: 'upload',
      runId,
      backendUrl: fixture.origin,
      item,
    })

    expect(response).toEqual({ success: true })
    expect(fixture.posts.find((entry) => entry.runId === runId)?.item).toEqual(item)
  })

  it('UC043: typeContent enters the chapter into a textarea editor', async () => {
    await reloadFixture()
    const text = CHAPTER_PARAGRAPHS.join('\n\n')
    const response = await askExtension<TypeContentResponse>(popup, {
      type: 'typeContent',
      selector: '#editor-textarea',
      text,
    })

    expect(response).toMatchObject({ ok: true, editor: 'value' })
    expect(await page.inputValue('#editor-textarea')).toBe(text)
    // The `.value` write is followed by synthetic input/change events, the framework contract.
    expect(await editorEvents(page)).toEqual([
      { editor: 'textarea', inputType: null, trusted: false },
    ])
  })

  it('UC043: typeContent enters the chapter into a contenteditable editor (T198)', async () => {
    await reloadFixture()
    const text = CHAPTER_PARAGRAPHS[0] as string
    const response = await askExtension<TypeContentResponse>(popup, {
      type: 'typeContent',
      selector: '#editor-ce',
      text,
    })

    // Before T198 this wrote `.value` on a contenteditable host: `ok: true`, editor empty.
    expect(response).toMatchObject({ ok: true, editor: 'contenteditable' })
    expect(await page.textContent('#editor-ce')).toBe(text)
    // The editor must see one *trusted* insertText input, i.e. its own typing pipeline.
    expect(await editorEvents(page)).toEqual([
      { editor: 'contenteditable', inputType: 'insertText', trusted: true },
    ])
  })

  it('UC043: an unsupported target fails loudly instead of reporting success', async () => {
    await reloadFixture()
    const response = await askExtension<TypeContentResponse>(popup, {
      type: 'typeContent',
      selector: '#not-an-editor',
      text: 'must not be typed',
    })

    expect(response).toMatchObject({ ok: false, editor: 'none', selector: '#not-an-editor' })
    expect(response.error).toBeUndefined()
    expect(await page.textContent('#not-an-editor')).toContain('not editable')
    expect(await editorEvents(page)).toEqual([])
  })

  it('UC043: with no web tab left the worker reports the miss', async () => {
    await page.close()
    const response = await askExtension<TypeContentResponse>(popup, {
      type: 'typeContent',
      selector: '#editor-textarea',
      text: 'nowhere to go',
    })

    expect(response).toMatchObject({ ok: false, editor: 'none' })
    expect(response.error).toContain('No web page tab')
  })
})
