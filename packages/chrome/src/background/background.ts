import type {
  TypeContentRequest,
  TypeContentResponse,
  UploadRequest,
  UploadResponse,
} from '../messages'
import { findTargetTab } from '../tab-target.js'

/** MV3 service worker — loaded as a module (manifest `background.type`), so it may import. */

/**
 * Default backend: the admin API (`mt serve`) that serves
 * `POST /api/runs/:id/items`. Port 3000 is `mt serve`'s default — 7777 is the
 * *router* (LLM gateway) port and has no runs API.
 */
const DEFAULT_BACKEND_URL = 'http://localhost:3000'

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ backendUrl: DEFAULT_BACKEND_URL })
})

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** UC043 upload half: hand the item to the backend HTTP source. */
async function runUpload(request: UploadRequest): Promise<UploadResponse> {
  const { runId, backendUrl, item } = request
  try {
    const response = await fetch(`${backendUrl}/api/runs/${runId}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    })
    return response.ok ? { success: true } : { success: false, error: `HTTP ${response.status}` }
  } catch (error) {
    return { success: false, error: failureMessage(error) }
  }
}

/** UC043 editor half: the content script owns the DOM, the worker only routes. */
async function runTypeContent(request: TypeContentRequest): Promise<TypeContentResponse> {
  const base: TypeContentResponse = {
    ok: false,
    editor: 'none',
    selector: request.selector,
  }
  const tabId = (await findTargetTab((info) => chrome.tabs.query(info)))?.id
  if (tabId === undefined) return { ...base, error: 'No web page tab to type into' }
  try {
    return (await chrome.tabs.sendMessage(tabId, request)) as TypeContentResponse
  } catch (error) {
    return { ...base, error: failureMessage(error) }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'upload') {
    runUpload(message as UploadRequest).then(sendResponse)
    return true
  }
  if (message.type === 'typeContent') {
    runTypeContent(message as TypeContentRequest).then(sendResponse)
    return true
  }
  return false
})
