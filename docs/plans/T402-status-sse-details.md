# T402 — webui: status-sse details content (logs/errors)

## Keywords

Keywords: webui, pwa, offline, spa, status bar

## Goal

Split with T442: the anchored popover is **dropped**; T442 owns the modal shell and transport info.
T402 supplies only the content rendered inside it: run info, log tail, errors.

## Time

Planned: 1h
Estimated: -

## Steps

- [x] Show active run id/state and last inspect tail (`GET /api/runs/:id/inspect`).
- [x] Show dead letters/errors and a copyable last-error line; empty states are explicit.
- [x] Mount as a section of the T442 modal (start only after T442 lands).

Delivered by [T442](T442-status-transport-modal.md): the `Active run` section of
`packages/components/src/shell/StatusTransportModal.vue` (run id/state/pipeline/updated, `logTail`, dead letters plus
failed checkpoint steps, one copy button for the last known error, explicit `No log lines.` / `No dead letters.` /
`No run selected.` states, inspect error with retry). Tests: `StatusTransportModal.test.ts`.

## Done when

- The T442 modal shows run info, log tail and errors with explicit empty states; tests cover each state.
<!-- provenance: row=8f0421f7bf65 -->
