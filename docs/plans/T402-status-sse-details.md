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

- [ ] Show active run id/state and last inspect tail (`GET /api/runs/:id/inspect`).
- [ ] Show dead letters/errors and a copyable last-error line; empty states are explicit.
- [ ] Mount as a section of the T442 modal (start only after T442 lands).

## Done when

- The T442 modal shows run info, log tail and errors with explicit empty states; tests cover each state.
<!-- provenance: row=8f0421f7bf65 -->
