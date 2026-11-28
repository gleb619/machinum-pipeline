export interface ScrapeRequest {
  type: 'scrape'
}

export interface ScrapeResponse {
  title: string
  content: string
  url: string
}

export interface UploadRequest {
  type: 'upload'
  runId: string
  backendUrl: string
  item: {
    title: string
    url: string
    content: string
  }
}

export interface TypeContentRequest {
  type: 'typeContent'
  selector: string
  text: string
}

/**
 * The editor kind `typeContent` wrote into. `none` means the selector matched nothing
 * supported: a `<textarea>`/`<input>` is `value`, a `contenteditable` host is
 * `contenteditable` (T198 — silently dropping it was the bug).
 */
export type TypeContentEditor = 'value' | 'contenteditable' | 'none'

export interface TypeContentResponse {
  ok: boolean
  editor: TypeContentEditor
  selector: string
  error?: string
}

export interface UploadResponse {
  success: boolean
  error?: string
}
