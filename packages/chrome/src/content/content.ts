/**
 * Content script — classic script, so no runtime `import`/`export` and no top-level
 * `import type` either: TypeScript would mark the file a module and append `export {};`,
 * which Chrome rejects when injecting a content script. Message shapes come in through
 * `import(...)` type aliases instead.
 */

type ScrapeRequest = import('../messages.js').ScrapeRequest
type ScrapeResponse = import('../messages.js').ScrapeResponse
type TypeContentEditor = import('../messages.js').TypeContentEditor
type TypeContentRequest = import('../messages.js').TypeContentRequest
type TypeContentResponse = import('../messages.js').TypeContentResponse

const MAX_CONTENT_CHARS = 50_000

function scrapePage(): { title: string; content: string } {
  const content = document.body.innerText
  return {
    title: document.title,
    content: content.substring(0, MAX_CONTENT_CHARS),
  }
}

/**
 * Replace the editor's whole content with `text`. `execCommand('insertText')` goes through
 * the editor's own pipeline and fires the trusted `beforeinput`/`input` pair a framework
 * (ProseMirror, CKEditor, ContentEditable-based CMSes) listens for; the direct assignment
 * is only the fallback when the browser refuses the command, and then the event is faked.
 */
function typeIntoContentEditable(el: HTMLElement, text: string): void {
  el.focus()
  const range = document.createRange()
  range.selectNodeContents(el)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  if (document.execCommand('insertText', false, text)) return
  el.textContent = text
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }))
}

/**
 * Enter `text` into the editor at `selector` (T198: contenteditable hosts have no `.value`,
 * so the old `el.value = text` left web editors empty and still reported success).
 */
function typeIntoEditor(selector: string, text: string): TypeContentEditor {
  const el = document.querySelector(selector) as HTMLElement | null
  if (!el) return 'none'
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    el.focus()
    el.value = text
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return 'value'
  }
  if (!el.isContentEditable) return 'none'
  typeIntoContentEditable(el, text)
  return 'contenteditable'
}

chrome.runtime.onMessage.addListener(
  (message: ScrapeRequest | TypeContentRequest, _sender, sendResponse) => {
    if (message.type === 'scrape') {
      const result = scrapePage()
      const response: ScrapeResponse = {
        title: result.title,
        content: result.content,
        url: window.location.href,
      }
      sendResponse(response)
      return true
    }
    if (message.type === 'typeContent') {
      const { selector, text } = message as TypeContentRequest
      const editor = typeIntoEditor(selector, text)
      const response: TypeContentResponse = { ok: editor !== 'none', editor, selector }
      sendResponse(response)
      return true
    }
    return false
  },
)
