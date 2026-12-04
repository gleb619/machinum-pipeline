import { afterEach, describe, expect, it, vi } from 'vitest'

interface FakeElementInit {
  isContentEditable?: boolean
}

class FakeField extends EventTarget {
  readonly tagName: string
  value = ''
  textContent: string | null = null
  isContentEditable: boolean
  focus = vi.fn()

  constructor(tagName: string, init: FakeElementInit = {}) {
    super()
    this.tagName = tagName
    this.isContentEditable = init.isContentEditable ?? false
  }
}

class FakeInput extends FakeField {
  constructor() {
    super('INPUT')
  }
}

class FakeTextArea extends FakeField {
  constructor() {
    super('TEXTAREA')
  }
}

type MessageListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (response: unknown) => void,
) => boolean

function stubDom(el: FakeField | null): void {
  vi.stubGlobal('HTMLInputElement', FakeInput)
  vi.stubGlobal('HTMLTextAreaElement', FakeTextArea)
  vi.stubGlobal('InputEvent', class extends Event {})
  vi.stubGlobal('document', {
    querySelector: () => el,
    createRange: () => ({ selectNodeContents: () => undefined }),
    execCommand: () => false,
  })
  vi.stubGlobal('window', { getSelection: () => null })
}

async function loadContentScript(): Promise<MessageListener> {
  let listener: MessageListener | undefined
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: {
        addListener: (fn: MessageListener) => {
          listener = fn
        },
      },
    },
  })
  vi.resetModules()
  // @ts-ignore — content.ts is a classic content script without exports, so TS finds no module
  await import('../src/content/content.js')
  if (!listener) throw new Error('content script registered no message listener')
  return listener
}

function typeContent(
  listener: MessageListener,
  selector: string,
  text: string,
): Record<string, unknown> {
  let response: Record<string, unknown> = {}
  listener({ type: 'typeContent', selector, text }, {}, (result) => {
    response = result as Record<string, unknown>
  })
  return response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('content script typeContent', () => {
  it('writes into a native field and reports the value editor', async () => {
    const input = new FakeInput()
    stubDom(input)
    const listener = await loadContentScript()

    const response = typeContent(listener, '#title', 'Chapter one')

    expect(response).toEqual({ ok: true, editor: 'value', selector: '#title' })
    expect(input.value).toBe('Chapter one')
    expect(input.focus).toHaveBeenCalledOnce()
  })

  it('writes into a contenteditable host and reports the contenteditable editor', async () => {
    const editor = new FakeField('DIV', { isContentEditable: true })
    const events: string[] = []
    editor.addEventListener('input', () => events.push('input'))
    stubDom(editor)
    const listener = await loadContentScript()

    const response = typeContent(listener, '.ProseMirror', 'Body text')

    expect(response).toEqual({ ok: true, editor: 'contenteditable', selector: '.ProseMirror' })
    expect(editor.textContent).toBe('Body text')
    expect(events).toEqual(['input'])
  })

  it('reports no editor for an unsupported element', async () => {
    stubDom(new FakeField('DIV'))
    const listener = await loadContentScript()

    const response = typeContent(listener, '#plain', 'text')

    expect(response).toEqual({ ok: false, editor: 'none', selector: '#plain' })
  })
})
