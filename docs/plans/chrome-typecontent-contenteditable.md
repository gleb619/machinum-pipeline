# T198 — chrome typeContent: contenteditable editors silently unsupported

## Keywords

Keywords: packages/chrome/src/background/background.ts, UC043, typeContent, executeScript, contenteditable, HTMLInputElement

## Goal

`packages/chrome/src/background/background.ts:42-52`: the `typeContent` injected function does `document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement` and sets `el.value = txt`. `querySelector` returns `Element`; for a contenteditable target (`<div contenteditable>` — what real web editors such as ProseMirror/Quix/slate mounts use, exactly the "web editor" UC043 targets) `value` is `undefined`, the assignment silently no-ops, and the handler still reports `{ success: true }` — a false-positive upload. Secondary: `packages/chrome/src/popup/popup.ts:58-66` posts to `/api/runs/:id/items` with its own raw `fetch` instead of the background `upload` message, duplicating the request path and skipping the background handler's normalized `{ success, error }` result (and its `Content-Type` contract drift risk). End state: the injected function branches on `isContentEditable` (set `textContent`, dispatch `input`/`change` bubbles for both shapes), returns false when the element matches neither shape, and the popup scrapes+uploads through the background `upload` message like every other caller.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 18m21s

## Steps

- [ ] Failing test in the chrome package tests (jsdom/happy-dom or a pure-function extraction): extract the injected body into a testable helper `setTypeContent(el, text)` — assert input/textarea path keeps `.value` behavior, a `div[contenteditable]` gets `textContent` + dispatched `input` event, and a plain `div` returns false (today the contenteditable case is unhandled → test red)
- [ ] `background.ts`: use the helper inside `executeScript.func`; keep the `{ success }` response but surface `false` (no element matched) as `{ success: false, error: 'no matching element for selector' }`
- [ ] `popup.ts`: replace the inline upload `fetch` with `chrome.runtime.sendMessage` + the existing `upload` message (`messages.ts` `UploadRequest`), keeping the same status updates; the scrape result payload must stay identical
- [ ] Update UC043 row in `docs/guiding/uc.md` if it names input-shaped editors only
- [ ] `pnpm lint && pnpm typecheck`; `pnpm build:bin && pnpm smoke:bin` if chrome sources are embedded (they are not part of the `mt` binary — skip if so)

## Done when

- `pnpm --filter=@mt/chrome exec vitest run` exits 0 incl. the new helper tests
- `pnpm lint && pnpm typecheck` exit 0
- Manual: on a page with `<div contenteditable>` the extension's type action fills the editor and dispatches `input`
<!-- provenance: row=ff795ea1093d layout=347ba342e2da -->
