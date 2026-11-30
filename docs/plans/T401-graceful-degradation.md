# T401 — webui: graceful degradation without API/network

## Keywords

Keywords: webui, pwa, offline, spa, status bar

## Goal

When the API is down or the browser is offline, keep the shell usable: cached data, disabled mutations, explicit retries.

## Time

Planned: 1h
Estimated: 17m57s

## Steps

- [ ] Add an `online` store (navigator + fetch failures) and a compact offline banner in the shell.
- [ ] Render cached pipelines/runs with a stale timestamp; never replace a non-empty list with an error.
- [ ] Disable Run/Install/Save-PUT actions while offline and explain why in the tooltip/toast.
- [ ] Cover API 500/offline paths with component tests and a Playwright offline pass.

## Done when

- Offline load shows the last data + banner; mutations are disabled and recover automatically when the API returns.
<!-- provenance: row=e2fd5fce1f01 -->
