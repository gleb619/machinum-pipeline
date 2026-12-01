# PWA shell (T398)

← [webui.md](../webui.md)

The admin UI is installable: web manifest, icons, service worker, standalone window. Everything
ships from `packages/components/public/`, so `vite build` copies it into `packages/components/dist/`
next to `index.html`; `assemble.mjs` puts that tree in `mt/dist/ui` and `build-bin.ts` embeds it as
`globalThis.__MT_UI__`. No extra build step is involved.

| File | Role |
| --- | --- |
| `public/manifest.webmanifest` | `name`/`short_name`, `start_url`/`scope` `/`, `display: standalone`, icons |
| `public/icons/icon.svg`, `icon-maskable.svg` | authored sources (Folio ink tile, paper `M`) |
| `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | raster icons referenced by the manifest |
| `public/offline-sw.js` | shell cache; never touches `/api/*` |
| `index.html` | `theme-color`, `rel="manifest"`, `apple-touch-icon` |
| `src/lib/pwa.ts` | mount-prefix aware registration, called from `src/main.ts` |

## Mount prefix (`/mt`) contract

Vite keeps `base: '/'` and every reference is root-absolute, so one build serves at `/` and behind a
prefix. The tunnelstack gateway (`projects/mt/mt_gateway.py`, `http://127.0.0.1:7821/mt/`) does the
prefixing: `href="/…`/`src="/…` in HTML and `"src"|"url"|"start_url"|"scope": "/…` in
`manifest`/`json` responses. The manifest therefore stays written for `/` and arrives as `/mt/`
behind the gateway — that is what keeps `start_url` inside `scope` in both deployments.

The document links the manifest with `crossorigin="use-credentials"`. Browsers otherwise fetch a
manifest without cookies, and the live tunnel sits behind Authelia `forward_auth`: the
cookie-less request is redirected to the login document, so Chrome sees `text/html` instead of the
manifest and never offers an install. The same attribute is harmless at `/`, where there is no
auth gate.

Vite dev also strips a leading `/mt` from incoming HTTP request URLs (`mt:dev-mount-prefix`,
`src/lib/dev-mount-prefix.ts`), so a direct probe such as `curl http://127.0.0.1:7820/mt/manifest.webmanifest`
answers the manifest rather than the SPA fallback. Production builds keep `base: '/'`; the gateway
still does the prefixing there. HMR WebSocket upgrades are never rewritten, because Vite matches
the handshake path against `MT_UI_HMR_PATH`.

The service worker cannot take that route. The gateway's JS rule prefixes only the literal
`'/sw.js'`, and it answers `404 no service worker` for the upstream path `/sw.js` — so the file is
named `offline-sw.js`, and `lib/pwa.ts` derives both the script URL and the scope from
`projectPathPrefix(location.pathname)` (`/mt/p/demo/` → `/mt/`). The path is read raw on purpose:
the gateway rewrites `window.location.pathname` into a prefix-free path for the SPA router, which
would hide the mount here. Inside the worker every path comes from `new URL('./', self.location)`,
so it needs no prefix knowledge at all.

## Production only

`serviceWorkerRegistration(pathname, production = import.meta.env.PROD)` returns `null` in dev, so
HMR never runs against a cached shell. `registerServiceWorker()` also no-ops where
`navigator.serviceWorker` is missing (webviews) and swallows a rejected registration: the PWA shell
is an enhancement, the app must still work as an ordinary website.

Caching policy: install precaches the shell plus every asset `index.html` itself references (Vite
emits the entry chunk, its CSS and the modulepreloaded chunks there, so that is the whole boot
graph). Navigations and non-hashed assets are then network-first — the cache is the fallback, and a
5xx counts as a failure too, because a stopped upstream behind the tunnel answers `502 mt-web
unreachable` rather than refusing the connection (a 404 still stays a 404) — while hashed
`assets/*` chunks are cache-first.
No `/api/` request is intercepted or cached. Serving a static GET never needs the bearer token (see
[webui.md](../webui.md) Auth), so an installed app loads its manifest and worker unauthenticated.

`manifest.id` is deliberately absent, which makes the identity the `start_url`: an install from `/`
and one from `/mt/` are two separate apps on the same profile.

## Regenerating the raster icons

ImageMagick renders the committed SVGs; `-strip` keeps the PNGs byte-small (both are < 6 KB):

```bash
cd packages/components/public/icons
convert -background none -depth 8 -strip icon.svg -resize 192x192 icon-192.png
convert -background none -depth 8 -strip icon.svg -resize 512x512 icon-512.png
convert -background none -depth 8 -strip icon-maskable.svg -resize 512x512 icon-maskable-512.png
```

The maskable variant is full-bleed (no rounded corners); its glyph already sits inside the 80 %
safe zone, so no extra padding is needed.

## Guards

- `src/lib/pwa.test.ts` — dev returns `null`; `/`, `/mt/`, `/mt/p/demo/`, `/p/demo/` targets.
- `src/lib/dev-mount-prefix.test.ts` — `/mt/...` request URLs are stripped for Vite dev, near
  misses stay untouched, and HMR upgrades keep the prefixed path.
- `src/lib/pwa-assets.test.ts` — manifest fields, every icon path exists, PNG `IHDR` matches the
  declared `sizes`, `index.html` links, and (when a build exists) that `dist/` carries all of it.
- `packages/webui/tests/ui-static.test.ts` — `MIME` in `server/standalone.ts` answers
  `application/manifest+json` for the manifest and `text/javascript` for the worker, keeps HEAD and
  the SPA fallback working, and 404s a missing asset instead of returning the document.
