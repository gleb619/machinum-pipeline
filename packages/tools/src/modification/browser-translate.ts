/**
 * Browser-backed Google Translate tool (headless Chrome page or remote worker).
 *
 * Implementation lives in `./browser-translate/`; this module keeps the historical import path
 * and export surface.
 */
export { splitTranslationChunks } from './browser-translate/chunks.js'
export { resolveChromePath } from './browser-translate/chrome.js'
export { createHeadlessGoogleEngine } from './browser-translate/headless-engine.js'
export { buildTranslatePage } from './browser-translate/page.js'
export { createRemoteGoogleEngine } from './browser-translate/remote-engine.js'
export { browserTranslate, createBrowserTranslate } from './browser-translate/tool.js'
export type {
  BrowserTranslateEngine,
  BrowserTranslateInput,
  BrowserTranslateOptions,
  BrowserTranslateOutput,
  RemoteBrowserTranslateEngineOptions,
  TranslationChunk,
} from './browser-translate/types.js'
