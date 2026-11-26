# T442 — webui: transport status modal on status-sse click

## Keywords

Keywords: webui, modal, packages/components/src/shell/StatusBar.vue, packages/components/src/App.vue

## Goal

Blocked by T441. **Absorbs T402**: T442 owns the UI shell (modal, trigger, transport section);
T402 keeps only the content data (run info, `GET /api/runs/:id/inspect` log tail, errors) rendered inside the modal. No popover.

## Time

Planned: 3h
Estimated: 45m

## Spec

- `data-testid="status-sse"` becomes a button (`aria-haspopup="dialog"`, `aria-expanded`). Glyph: ● sse live, ◐ polling, ○ offline.
- Click opens modal `data-testid="status-sse-modal"`, Teleported to `body`: `fixed inset-0` backdrop,
  panel max-h `min(24rem,80vh)`, internal `overflow-auto overscroll-contain`, z-index above splitpanes/graph.
- Root is `h-screen overflow-hidden` (App.vue ~942): verify the body does not scroll; do not toggle body overflow
  unless it does. If a scroll lock is needed use a scrollbar-gutter-safe approach; restore on close, unmount, route change, HMR.
- Focus trap; close on Escape, backdrop, close button; restore focus to trigger. Fits mobile; clamped inside viewport when opened from the footer.
- Content: active tier and why (last error, retries, next upgrade attempt), last event time, online/offline,
  buttons force sse / force poll / retry, run info, log tail and errors (T402).

## Steps

- [x] Wire App.vue `:sse` (hardcoded false, ~1103) to the T441 transport state — `:live="live"` from
      `liveState()` + `onLiveState()`, owned by the shell.
- [x] StatusBar.vue: button trigger, glyphs, aria attributes.
- [x] New `StatusTransportModal.vue` (Teleport, focus trap, scroll handling per spec).
- [x] Transport section + manual force/retry buttons; T402 content section.
- [x] Vitest component tests: open/close/Escape/backdrop, focus restore, scroll-lock cleanup, double-open, unmount while open.
- [x] Layout test: no document scrollbar growth; panel inside viewport at small sizes — jsdom renders no layout, so the
      test asserts the contract instead (`fixed inset-0 z-50`, `max-h-[min(24rem,80vh)]`, single internal
      `overflow-auto overscroll-contain`, teleported out of the footer) and that the scroll lock is applied only when the
      scrolling element actually overflows and is released on close/unmount.
- [x] Pitfalls checked: scroll bleed, stuck lock, clipping by overflow-hidden footer (hence Teleport), z-index vs graph.

Needed a T441 module extension for the buttons and the timestamp: `LiveTransport.force()` / `.retry()` and
`LiveState.lastEventAt` (plus `forceLiveTier` / `retryLiveTransport` on the singleton).

## Done when

- Clicking `status-sse` opens the modal with tier, errors and logs.
- Escape returns focus to the trigger; no scrollbar appears or stays.
- Component and layout tests green; pitfalls list verified.
<!-- provenance: row=6d147014c810 -->
