# T402 — webui: status-sse details popover

## Keywords

Keywords: webui, pwa, offline, spa, status bar

## Goal

Make `data-testid="status-sse"` actionable: a compact anchored popover with connection state, run details, latest logs and errors.

## Time

Planned: 1h
Estimated: -

## Steps

- [ ] Wrap the status element in a `relative` anchor; open an absolutely positioned panel (`bottom-full right-0`, bounded width/height, internal scroll).
- [ ] Show SSE/online state, active run id/state and last inspect tail (`GET /api/runs/:id/inspect`).
- [ ] Show dead letters/errors and a copyable last-error line; empty states are explicit.
- [ ] Close on Escape/outside click; assert no document scrollbar growth in a layout test.

## Done when

- Clicking `status-sse` opens a panel inside the viewport, shows logs/errors, and adds no page scrollbar.
<!-- provenance: row=c54f3a0e6308 -->
