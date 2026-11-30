# T400 — webui: offline app-shell cache

## Keywords

Keywords: webui, pwa, offline, spa, status bar, packages/webui/src, packages/components/src

## Goal

Serve the UI resources from a versioned service-worker cache so the shell, fonts and Monaco workers work with no network.

## Time

Planned: 1h
Estimated: 21m42s

## Steps

- [x] Precache `index.html`, hashed JS/CSS, fonts and Monaco worker chunks at install time using the build manifest.
- [x] Use a cache-first strategy for static assets and network-first with cache fallback for `/api/*` GETs.
- [x] Prefix every cached URL with the `/mt` base and version the cache by build hash; clean old caches on activate.
- [x] Test offline in Chrome (ad-hoc Playwright `context.set_offline(true)` pass) and with a node simulation of the generated worker.

## Done when

- With the network disabled, `/mt/` loads from cache, Monaco opens and the last good lists render.
- Cache name embeds the build hash and stale caches are purged on activate; `/api/*` GETs fall back to the cached response only when the network fails.
<!-- provenance: row=85354365a957 -->
