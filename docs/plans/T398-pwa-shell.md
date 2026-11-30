# T398 — webui: installable PWA shell

## Keywords

Keywords: webui, pwa, offline, spa, status bar, packages/webui/src, packages/components/src

## Goal

Make the admin UI installable: web manifest, service-worker registration, standalone window and icons, all reachable behind the `/mt` prefix.

## Time

Planned: 1h
Estimated: 21m42s

## Steps

- [ ] Add `manifest.webmanifest` (name, short_name, start_url, scope, display standalone, theme/background, 192/512 icons).
- [ ] Ship icons as static assets and reference them from the manifest and `index.html`.
- [ ] Register a service worker from `main.ts` only in production; keep dev/HMR unregistered.
- [ ] Verify install prompt + standalone launch on `http://127.0.0.1:7821/mt/`.

## Done when

- Chrome shows an install prompt, the app opens standalone, and `manifest.start_url` keeps the `/mt/` base.
- Service worker registers only in a production build (`import.meta.env.PROD`); dev/HMR loads show no `sw.js` registration.
<!-- provenance: row=622b70343131 -->
