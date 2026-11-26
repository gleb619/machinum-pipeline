# T446 — `el.click()` "throws" for rail / history / stub buttons

## Keywords

Keywords: studio, chromium, automation, testid, click, vue

## Goal

Not reproducible on HEAD with Chromium (playwright-cli, `:7820`): `document.querySelector(id).click()`
returns normally for `sidebar-tools`, `agent-chat-history` (drawer open), `run-not-found-back` (stub
rendered), 0 console errors / 0 warnings. Root cause is harness-side, not the app:

1. `sidebar-pipelines` / `sidebar-runs` are the **panel section** ids, not the rail tabs —
   they exist only while that panel is open (Sidebar.vue:472, :551). On `#/tools` or a closed panel
   the query returns `null` and `null.click()` throws TypeError.
2. `agent-chat-history` lives inside `v-if="open"` (drawer), `run-not-found-back` renders only after
   `/api/runs/:id/inspect` rejects — both are absent while loading.
3. Real pointer clicks use Playwright auto-waiting, which is why they "work".

No handler in `packages/components/src` reads `event.currentTarget`/`closest()`, uses
`pointerdown`-only listeners, or awaits before touching the event, so the "async handler" hypothesis
is ruled out. Recommended harness fix: wait for the selector (`locator.click()`/`waitFor`) instead
of a one-shot `querySelector`.

## Time

Planned: 5m
Estimated: 5m

## Steps

- [x] Reproduce all three selectors in Chromium on `:7820`.
- [x] Grep handlers for event-object-after-await / `closest` / `pointerdown` patterns.
- [x] Record null-query evidence (`sidebar-pipelines` absent outside its panel).

## Done when

Findings recorded; no app change needed.
