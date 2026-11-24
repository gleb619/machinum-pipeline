import { escapeHtml, safeJsonForScript, splitTranslationChunks } from './chunks.js'
import { PAGE_ENDPOINT } from './constants.js'

// The local page that performs the translation from inside headless Chrome.

export const PAGE_SCRIPT = `
(() => {
  const ENDPOINT = '${PAGE_ENDPOINT}'

  async function translateChunk(chunk, sourceLang, targetLang) {
    const body = new URLSearchParams()
    body.set('client', 'gtx')
    body.set('sl', sourceLang)
    body.set('tl', targetLang)
    body.set('dt', 't')
    body.set('q', chunk)
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    })
    if (!response.ok) throw new Error('translate endpoint returned HTTP ' + response.status)
    const data = await response.json()
    const segments = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : []
    let translated = ''
    for (const segment of segments) {
      if (Array.isArray(segment) && typeof segment[0] === 'string') translated += segment[0]
    }
    return translated
  }

  const source = document.getElementById('mt-source')
  const text = source && typeof source.textContent === 'string' ? source.textContent : ''
  const root = document.documentElement
  const sourceLang = root.getAttribute('data-source-lang') || 'auto'
  const targetLang = root.getAttribute('data-target-lang') || 'en'

  ;(async () => {
    try {
      const chunksNode = document.getElementById('mt-chunks')
      const chunks = chunksNode ? JSON.parse(chunksNode.textContent || '[]') : []
      let translated = ''
      for (const chunk of chunks) {
        if (!chunk || typeof chunk.text !== 'string' || !chunk.text) continue
        const core = await translateChunk(chunk.text, sourceLang, targetLang)
        translated +=
          (typeof chunk.leading === 'string' ? chunk.leading : '') +
          core +
          (typeof chunk.trailing === 'string' ? chunk.trailing : '')
      }
      window.__MT_TRANSLATE_RESULT__ = translated
      window.__MT_TRANSLATE_DONE__ = true
    } catch (error) {
      window.__MT_TRANSLATE_ERROR__ = error && error.message ? String(error.message) : String(error)
    }
  })()
})()
`

/** Build the local page that performs the translation from inside headless Chrome. */
export function buildTranslatePage(input: {
  text: string
  sourceLang?: string
  targetLang: string
}): string {
  const sourceLang = input.sourceLang?.trim()
  const htmlLang = !sourceLang || sourceLang === 'auto' ? 'en' : sourceLang
  const pageSourceLang = !sourceLang || sourceLang === 'auto' ? 'auto' : sourceLang
  const chunks = splitTranslationChunks(input.text)
  return `<!doctype html>
<html lang="${escapeHtml(htmlLang)}" data-source-lang="${escapeHtml(pageSourceLang)}" data-target-lang="${escapeHtml(input.targetLang)}">
<head>
<meta charset="utf-8">
<title>browser-translate</title>
</head>
<body>
<pre id="mt-source">${escapeHtml(input.text)}</pre>
<script id="mt-chunks" type="application/json">${safeJsonForScript(chunks)}</script>
<script>
${PAGE_SCRIPT}
</script>
</body>
</html>`
}
